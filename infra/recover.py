"""Import a validated, private snapshot into a fresh Docker project. No activation."""
import contextlib
import fcntl
import hashlib
import json
import os
from pathlib import Path
import re
import secrets
import shutil
import sqlite3
import subprocess
import tarfile

REPO = Path(__file__).resolve().parent.parent
MIB = 1024 ** 2
ENV = {"PATH": "/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin",
       "HOME": "/root", "DOCKER_HOST": "unix:///var/run/docker.sock"}


def run(*cmd, stdin=subprocess.DEVNULL):
    # Do not leak SQL diagnostics, container configuration or application output.
    return subprocess.run(cmd, stdin=stdin, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL,
                          env=ENV, cwd=REPO, check=True).stdout.decode().strip()


def configuration(stage, target, storage, budget, project, require):
    # Never source .env or import Compose, socket, bind or host path overrides.
    settings = {}
    allowed = re.compile(r"POSTGRES_(?:USER|DB|PASSWORD)|ZCLOUD_(?:AUTH_ENCRYPTION_KEY|"
                         r"REQUIRE_VERIFIED_EMAIL|EXPIRED_RETENTION_DAYS|SMTP_URL|MAIL_FROM|"
                         r"OAUTH_(?:GOOGLE|GITHUB|DISCORD)_CLIENT_(?:ID|SECRET)|MIDTRANS_(?:SERVER_KEY|PRODUCTION))")
    for line in (stage / ".env").read_text().splitlines():
        name, sep, value = line.partition("=")
        if sep and allowed.fullmatch(name):
            require(name not in settings and not any(c in value for c in "\x00\r\n"),
                    "Konfigurasi arsip tidak valid.")
            settings[name] = value
    for name in ("POSTGRES_USER", "POSTGRES_DB"):
        require(re.fullmatch(r"[a-zA-Z_][a-zA-Z0-9_]{0,62}", settings.get(name, "zcloud")),
                "Nama database atau pengguna PostgreSQL tidak didukung.")
    require(re.fullmatch(r"[a-zA-Z0-9._~-]+", settings.get("POSTGRES_PASSWORD", "")),
            "Password PostgreSQL kosong atau tidak sesuai format installer.")
    settings.update(COMPOSE_PROJECT_NAME=project, ZCLOUD_SITE=":80", ZCLOUD_BIND="127.0.0.1",
                    ZCLOUD_HTTP_PORT="3000", ZCLOUD_AUTH_ORIGIN="http://127.0.0.1:3000",
                    ZCLOUD_AGENT_DIR=target / ".agent", ZCLOUD_STATE_DIR=target / ".engine",
                    ZCLOUD_DOCKER_SOCKET="/var/run/docker.sock", ZCLOUD_XFS_STORAGE_DIR=storage,
                    ZCLOUD_STORAGE_BUDGET_MIB=budget)
    return "".join(f"{name}={value}\n" for name, value in settings.items())


def check_files(archive, directory, require):
    with tarfile.open(archive, "r|gz") as data:
        for item in data:
            path = directory / item.name
            if item.isreg():
                with data.extractfile(item) as src, path.open("rb") as dest:
                    require(hashlib.file_digest(src, "sha256").digest() == hashlib.file_digest(dest, "sha256").digest(),
                            "Isi file volume hasil restore tidak cocok.")
            else:
                require(item.isdir() and path.is_dir(), "Struktur volume tidak cocok.")
            info = path.stat()
            require((info.st_uid, info.st_gid) == (item.uid, item.gid), "Pemilik file volume tidak cocok.")


def check_engine(info, cpu, memory, require):
    require(all(type(n) is int and n > 0 for n in (cpu, memory, info.get("NCPU"), info.get("MemTotal"))),
            "Kapasitas CPU atau RAM node atau Docker tidak valid.")
    limits = {"CpuCfsQuota": "CPU", "MemoryLimit": "RAM", "SwapLimit": "swap", "PidsLimit": "PID"}
    missing = [name for key, name in limits.items() if info.get(key) is not True]
    require(not missing, "Docker tujuan tidak mendukung batas " + ", ".join(missing)
            + ". Periksa cgroup daemon Docker sebelum pemulihan.")
    require(info["NCPU"] * 1000 >= cpu and info["MemTotal"] // MIB >= memory,
            "CPU atau RAM host pengganti lebih kecil dari alokasi node asal.")


def recover(stage, target, storage, require):
    print("Memeriksa target, Docker, kapasitas dan XFS.", flush=True)
    require(target.parent.stat().st_uid == 0 and re.fullmatch(r"/[-a-zA-Z0-9_./]+", str(target)),
            "Direktori induk tujuan harus dimiliki root dan path harus sederhana.")
    require(storage.is_absolute() and storage == storage.resolve(strict=True) and storage != Path("/")
            and re.fullmatch(r"/[-a-zA-Z0-9_./]+", str(storage))
            and run("findmnt", "-nro", "FSTYPE", "-M", storage) == "xfs"
            and {"prjquota", "pquota"}.intersection(run("findmnt", "-nro", "OPTIONS", "-M", storage).split(",")),
            "Gunakan mount XFS khusus dengan prjquota aktif.")
    require(storage.stat().st_uid == 0 and not storage.stat().st_mode & 0o022 and not any(storage.iterdir()),
            "Mount XFS harus kosong, milik root dan tidak dapat ditulis pengguna lain.")
    require((REPO / "bot/baileys.mjs").is_file(), "Siapkan adapter operator di bot/baileys.mjs.")
    scope = (stage / "node-scope.txt").read_text("ascii").strip()
    budget = shutil.disk_usage(storage).free * 9 // (10 * MIB)
    with contextlib.closing(sqlite3.connect((stage / "node.sqlite").as_uri() + "?immutable=1", uri=True)) as db:
        db.execute("PRAGMA trusted_schema=OFF")
        cpu, memory = db.execute("SELECT cpu_milli, memory_mib FROM node").fetchone()
        check_engine(json.loads(run("docker", "info", "--format", "{{json .}}")), cpu, memory, require)
        rows = db.execute("SELECT id, storage_mib, storage_project, desired, runtime FROM instances").fetchall()
        require(all(0 < size <= 99999999 and desired in ("running", "stopped") and runtime == "whatsapp"
                    for _, size, _, desired, runtime in rows), "Instance belum stabil atau runtime tidak didukung.")
        require(sum(row[1] for row in rows) <= budget, "Reservasi disk melebihi kapasitas XFS tujuan.")
        projects = [row[2] for row in rows if row[2] is not None]
        require(len(set(projects)) == len(projects) and all(0 < p <= 999999999 for p in projects),
                "Project ID XFS tidak valid atau ganda.")
    project = "zcrestore" + secrets.token_hex(10)
    config = configuration(stage, target, storage, budget, project, require)
    with open("/run/zcloud-recovery.lock", "a") as lock:
        fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        for kind in ("container", "volume", "network"):
            flags = ["--all"] if kind == "container" else []
            require(not run("docker", kind, "ls", *flags, "-q", "--filter", "label=io.zcloud.node=" + scope),
                    "Scope node masih digunakan di Docker tujuan.")
        volumes = set(run("docker", "volume", "ls", "-q").splitlines())
        require(not any(name.startswith("zc-" + scope + "-") for name in volumes)
                and project + "_pg_data" not in volumes and not any(storage.iterdir()),
                "Resource tujuan sudah ada.")
        print("Menguji adapter tanpa jaringan dan membangun helper kuota.", flush=True)
        runtime = run("bash", "infra/prepare-runtime.sh")
        require(re.fullmatch("sha256:[0-9a-f]{64}", runtime), "ID image WhatsApp tidak valid.")
        config += f"ZCLOUD_WHATSAPP_IMAGE_ID={runtime}\n"
        helper = run("docker", "build", "-q", "-f", "engine/Dockerfile.quota", "engine")
        require(re.fullmatch("sha256:[0-9a-f]{64}", helper), "Build helper XFS gagal.")
        target.mkdir(mode=0o700)
        pending = target / ".restore-incomplete"
        pending.write_text(project + "\n")
        (target / ".env").write_text(config)
        state = target / ".engine"
        state.mkdir(mode=0o700)
        agent = target / ".agent"
        agent.mkdir()
        os.chown(agent, 0, 1000)
        agent.chmod(0o750)
        shutil.copyfile(stage / "node.sqlite", state / "node.sqlite")
        # Assign project IDs to legacy volumes on the new, empty pool only.
        with contextlib.closing(sqlite3.connect(state / "node.sqlite")) as db, db:
            db.execute("PRAGMA trusted_schema=OFF")
            for identifier, _, number, _, _ in rows:
                if number is None:
                    number = db.execute("INSERT INTO storage_projects(instance_id) VALUES (?)", (identifier,)).lastrowid
                    require(number not in projects, "Konflik project ID XFS.")
                    db.execute("UPDATE instances SET storage_project=? WHERE id=?", (number, identifier))
                else:
                    require(db.execute("SELECT instance_id FROM storage_projects WHERE id=?", (number,)).fetchone()
                            == (identifier,), "Project XFS tidak sesuai dengan pemilik instance.")
        compose = ["docker", "compose", "-p", project, "--env-file", target / ".env", "-f", "compose.yml"]
        def cli(*args):
            return run(*compose, "run", "--rm", "--no-deps", "-T", "-e",
                       "ZCLOUD_RESTORE_QUOTA_IMAGE=" + helper, "--entrypoint", "node", "agent",
                       "--disable-warning=ExperimentalWarning", "engine/cli.mjs", *args)

        print("Memulihkan identitas dan memeriksa project quota.", flush=True)
        run(*compose, "build", "agent")
        cli("node", "check-storage")
        cli("node", "rebind", "--yes")
        require(cli("node", "scope") == scope, "Scope node berubah.")
        print("Memulihkan database PostgreSQL kosong.", flush=True)
        try:
            run(*compose, "up", "-d", "--wait", "--wait-timeout", "90", "postgres")
            with (stage / "postgres.dump").open("rb") as dump:
                run(*compose, "exec", "-T", "postgres", "sh", "-ec",
                    'pg_restore --single-transaction --no-owner --no-privileges -U "$POSTGRES_USER" -d "$POSTGRES_DB"', stdin=dump)
            owners = run(*compose, "exec", "-T", "postgres", "sh", "-ec",
                         'psql -At -v ON_ERROR_STOP=1 -U "$POSTGRES_USER" -d "$POSTGRES_DB" -c "$1"', "qa",
                         'SELECT "engineId", "engineIdentity" FROM managed_instances WHERE "purgedAt" IS NULL')
            with contextlib.closing(sqlite3.connect(state / "node.sqlite")) as db:
                mapping = dict(db.execute("SELECT id, identity FROM instances"))
            entries = owners.splitlines()
            require(len(entries) == len(mapping) and set(entries) == {f"{key}|{value}" for key, value in mapping.items()},
                    "Inventaris pemilik PostgreSQL dan identitas SQLite tidak cocok. Periksa provisioning yang tertunda.")
        finally:
            run(*compose, "stop", "postgres")
        print("Memulihkan dan memeriksa isi volume.", flush=True)
        for identifier, *_ in rows:
            volume = f"zc-{scope}-{identifier}-session"
            args = ("instance", "prepare-storage", identifier)
            require(json.loads(cli(*args))["volume"] == volume, "Volume tujuan tidak cocok.")
            archive = stage / "volumes" / (volume + ".tar.gz")
            with archive.open("rb") as data:
                run("docker", "run", "--rm", "-i", "--network", "none", "--read-only",
                    "--security-opt", "no-new-privileges", "--mount", f"type=volume,source={volume},target=/data",
                    "--entrypoint", "sh", "postgres:16-alpine", "-ec",
                    'test -z "$(ls -A /data)" && tar -xzpf - -C /data', stdin=data)
            check_files(archive, storage / volume, require)
        require(cli("node", "verify-restore") == scope, "Verifikasi akhir node gagal.")
        pending.write_text(scope + "\n")
        pending.rename(target / ".restore-ready")
