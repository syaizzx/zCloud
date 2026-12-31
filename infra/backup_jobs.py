"""Opt-in systemd jobs for one zCloud deployment or its independent recovery host."""
import argparse
from contextlib import closing
import fcntl
import hashlib
import os
from pathlib import Path
import re
import sqlite3
import stat
import subprocess
import sys
import tempfile
import time
from datetime import datetime, timezone

ROOT = Path(__file__).resolve().parents[1]
NAME = r"zcloud-(\d{8}T\d{6}Z)-[a-zA-Z0-9]{8}"
PENDING = re.compile(NAME + r"\.tar\.age")
SENT = re.compile(NAME + r"-([0-9a-f]{64})\.tar\.age")


class Failure(Exception):
    pass


def require(condition, reason):
    if not condition:
        raise Failure(reason)


def config(key, default=""):
    value = os.environ.get("ZCLOUD_BACKUP_" + key, default)
    require(value, "configuration")
    return value


def number(key, default):
    value = config(key, str(default))
    require(value.isascii() and value.isdigit() and 0 < int(value) <= 10000, "configuration")
    return int(value)


def private(path, directory=False):
    require(path.is_absolute() and path.resolve() == path, "unsafe-path")
    if directory:
        path.mkdir(exist_ok=True, mode=0o700)
    info = path.stat()
    require((stat.S_ISDIR if directory else stat.S_ISREG)(info.st_mode)
            and info.st_uid == os.geteuid() and not info.st_mode & 0o077, "unsafe-permissions")
    return path


def run(args, **kwargs):
    return subprocess.run(args, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL,
                          check=True, **kwargs).stdout


def digest(path):
    with private(path).open("rb") as stream:
        require(stream.readline(32) == b"age-encryption.org/v1\n", "invalid-archive")
        stream.seek(0)
        return hashlib.file_digest(stream, "sha256").hexdigest()


def sftp(directory, batch):
    # Batch paths are generated locally or matched against SENT, never shell input.
    ssh = private(Path(config("SSH_CONFIG")))
    return run(["sftp", "-q", "-F", ssh, "-oBatchMode=yes", "-oStrictHostKeyChecking=yes",
                "-oConnectTimeout=15", "-oServerAliveInterval=30", "-oServerAliveCountMax=3",
                "-b", "-", "zcloud-archive"], input=("cd backups\n" + batch + "\n").encode(),
               cwd=directory, timeout=number("TRANSFER_MINUTES", 60) * 60)


def snapshot(state):
    deployment = Path(config("DEPLOYMENT"))
    require(deployment.is_absolute() and (deployment / ".zcloud-install").is_file(), "deployment")
    require(not state.is_relative_to(deployment.resolve()), "unsafe-path")
    pending = private(state / "pending", True)
    # backup.sh owns the deployment lock and restores services before publishing.
    run(["bash", ROOT / "backup.sh", pending, config("RECIPIENT"), deployment])


def fresh(name):
    stamp = datetime.strptime(SENT.fullmatch(name)[1], "%Y%m%dT%H%M%SZ").replace(tzinfo=timezone.utc)
    require(0 <= time.time() - stamp.timestamp() <= number("MAX_HOURS", 26) * 3600, "stale")


def latest(directory):
    listing = sftp(directory, "ls -1").decode("ascii", errors="replace").splitlines()
    names = [line for line in listing if SENT.fullmatch(line)]
    require(names, "missing")
    name = max(names)
    fresh(name)
    return name


def watch(state):
    # Runs independently on the recovery host, even if the source VPS is down.
    latest(state)
    marker = state / "last-verified"
    require(marker.is_file() and 0 <= time.time() - marker.stat().st_mtime
            <= number("VERIFY_HOURS", 192) * 3600, "verification-overdue")


def sync(state):
    pending = private(state / "pending", True)
    sent = private(state / "sent", True)
    keep = number("KEEP", 7)
    require(keep >= 2, "configuration")
    for path in sorted(pending.iterdir(), reverse=True):
        if not PENDING.fullmatch(path.name):
            continue
        checksum = digest(path)
        name = path.name.removesuffix(".tar.age") + "-" + checksum + ".tar.age"
        with tempfile.TemporaryDirectory(dir=state) as tmp:
            # Publish only after reading back and comparing the entire encrypted file.
            check = Path(tmp) / "copy"
            sftp(state, f"put pending/{path.name} .{name}.part\nget .{name}.part {check.relative_to(state)}")
            require(digest(check) == checksum, "transfer-integrity")
            sftp(state, f"rename .{name}.part {name}")
        path.replace(sent / name)
    archives = sorted((p for p in sent.iterdir() if SENT.fullmatch(p.name)), reverse=True)
    require(archives, "missing")
    fresh(archives[0].name)
    # Never delete remote data, manual backups, pending transfers or unknown files.
    if len(archives) > keep:
        require(digest(archives[0]) == SENT.fullmatch(archives[0].name)[2], "local-integrity")
        for path in archives[keep:]:
            private(path).unlink()


def restore_postgres(snapshot):
    # No ports, host mounts or customer application. The image's anonymous volume
    # is removed along with this disposable container.
    cid = run(["docker", "run", "--rm", "-d", "--network", "none", "--cpus", "1",
               "--memory", "512m", "--security-opt", "no-new-privileges",
               "-e", "POSTGRES_HOST_AUTH_METHOD=trust", "postgres:16-alpine"]).decode().strip()
    require(re.fullmatch("[0-9a-f]{64}", cid), "postgres")
    try:
        for _ in range(90):
            try:
                run(["docker", "exec", cid, "pg_isready", "-h", "127.0.0.1", "-U", "postgres"], timeout=10)
                break
            except subprocess.CalledProcessError:
                time.sleep(1)
        else:
            raise Failure("postgres-start")
        with (snapshot / "postgres.dump").open("rb") as source:
            run(["docker", "exec", "-i", cid, "pg_restore", "--single-transaction", "--no-owner",
                 "--no-privileges", "-U", "postgres", "-d", "postgres"], stdin=source, timeout=3600)
        psql = ["docker", "exec", cid, "psql", "-XAt", "-v", "ON_ERROR_STOP=1", "-U", "postgres", "-c"]
        run([*psql, "SELECT 1 FROM users, invoices, subscriptions LIMIT 0"], timeout=60)
        rows = run([*psql, 'SELECT "engineId", "engineIdentity" FROM managed_instances '
                    'WHERE "purgedAt" IS NULL'], timeout=60).decode().splitlines()
        with closing(sqlite3.connect((snapshot / "node.sqlite").as_uri() + "?immutable=1", uri=True)) as db:
            db.execute("PRAGMA trusted_schema=OFF")
            engine = db.execute("SELECT id, identity FROM instances").fetchall()
        require(sorted(rows) == sorted(f"{key}|{identity}" for key, identity in engine), "inventory")
    finally:
        run(["docker", "stop", "-t", "15", cid], timeout=45)


def verify(state):
    identity = private(Path(config("IDENTITY")))
    with tempfile.TemporaryDirectory(dir=state) as tmp:
        work = Path(tmp)
        name = latest(work)
        sftp(work, f"get {name} copy.age")
        archive = work / "copy.age"
        require(digest(archive) == SENT.fullmatch(name)[2], "remote-integrity")
        run(["bash", ROOT / "restore.sh", archive, "--identity", identity,
             "--prepare", work / "snapshot"], timeout=3600)
        restore_postgres(work / "snapshot")
    (state / "last-verified").touch()


def notify(state, job, event):
    print(f"zCloud backup {job} {event}", file=sys.stderr, flush=True)
    hook = os.environ.get("ZCLOUD_BACKUP_NOTIFY")
    if hook:
        run([private(Path(hook)), job, event], cwd=state, timeout=30)


def execute(job, state):
    incident = state / (job + ".incident")
    try:
        {"snapshot": snapshot, "sync": sync, "verify": verify, "watch": watch}[job](state)
    except (Failure, OSError, subprocess.SubprocessError, ValueError, sqlite3.Error) as error:
        reason = str(error) if isinstance(error, Failure) else "job-failed"
        if (not incident.exists() or incident.read_text() != reason
                or time.time() - incident.stat().st_mtime >= 21600):
            notify(state, job, reason)
            incident.write_text(reason)
        else:
            print(f"zCloud backup {job} {reason}", file=sys.stderr)
        return 1
    if incident.exists():
        notify(state, job, "recovered")
        incident.unlink()
    print(f"zCloud backup {job} OK")
    return 0


if __name__ == "__main__":
    os.umask(0o077)
    parser = argparse.ArgumentParser()
    parser.add_argument("job", choices=["snapshot", "sync", "verify", "watch"])
    args = parser.parse_args()
    try:
        state = private(Path(config("DIR")), True)
        with (state / (args.job + ".lock")).open("a") as lock:
            fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
            sys.exit(execute(args.job, state))
    except BlockingIOError:
        sys.exit("zCloud backup busy")
    except (Failure, OSError, subprocess.SubprocessError, ValueError):
        sys.exit("zCloud backup: periksa konfigurasi, izin dan pengiriman peringatan.")
