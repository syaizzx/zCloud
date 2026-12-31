"""Local read-only checks. Only fixed diagnostics may reach the terminal."""
import argparse
from datetime import datetime, timezone
import hashlib
import http.client
import json
import os
from pathlib import Path
import re
import socket
import ssl
import stat
import subprocess
import sys
import time

BACKUP_CONF = Path("/etc/zcloud/backup.conf")
TIMEOUT = 8
CODES = {"OK": 0, "SKIP": 0, "WARN": 1, "FAIL": 2}
HOST_CHECKS = ("agent", "runtime", "xfs", "firewall")
BLOCKED = (OSError, ValueError, KeyError, TypeError, RuntimeError, subprocess.SubprocessError,
           http.client.HTTPException)


def run(*args):
    # Never inherit a remote Docker context, proxy, user configuration or secrets.
    return subprocess.run(args, cwd="/", env={"PATH": "/usr/sbin:/usr/bin:/sbin:/bin", "HOME": "/proc/self",
                                     "DOCKER_HOST": "unix:///var/run/docker.sock"},
                          stdin=subprocess.DEVNULL, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL,
                          timeout=TIMEOUT, check=True, text=True).stdout.strip()


def settings(path):
    info = path.lstat()
    if not stat.S_ISREG(info.st_mode) or info.st_size > 262144 or info.st_mode & 0o077 or info.st_uid != os.geteuid():
        raise ValueError
    values = {}
    for line in path.read_text().splitlines():
        key, sep, value = line.partition("=")
        if sep and re.fullmatch("[A-Z][A-Z0-9_]*", key):
            if key in values:
                raise ValueError
            values[key] = value
    return values


def containers(root):
    # Select by the exact working directory, even for randomly named panel projects.
    output = run("docker", "ps", "-a", "--no-trunc", "--filter",
                 f"label=com.docker.compose.project.working_dir={root}", "--format",
                 '{{.ID}} {{.Label "com.docker.compose.service"}} {{.Label "com.docker.compose.oneoff"}}')
    result = {}
    for line in output.splitlines():
        cid, name, once = line.split()
        if once.lower() == "true":
            continue
        if name in result or not re.fullmatch("[a-f0-9]{64}", cid):
            raise ValueError
        result[name] = cid
    return result


def compose_ok(hosting):
    version = run("docker", "compose", "version", "--short")
    parts = re.fullmatch(r"v?(\d+)\.(\d+)\.(\d+)(?:[-+].*)?", version)
    return parts and (hosting or tuple(map(int, parts.groups())) >= (2, 24, 4))


def service_ok(cid, name):
    state = run("docker", "inspect", "--type=container", "--format",
                "{{.State.Status}} {{if .State.Health}}{{.State.Health.Status}}{{else}}none{{end}}", cid)
    return state == "running healthy" or (name == "proxy" and state == "running none")


def sql(cid, env, query):
    user, db = env.get("POSTGRES_USER", "zcloud"), env.get("POSTGRES_DB", "zcloud")
    if not all(re.fullmatch("[A-Za-z_][A-Za-z0-9_]{0,62}", v) for v in (user, db)):
        raise ValueError
    return run("docker", "exec", "-e", "PGOPTIONS=-c default_transaction_read_only=on -c statement_timeout=4000",
               cid, "psql", "-XAtqw", "-v", "ON_ERROR_STOP=1", "-U", user, "-d", db, "-c", query)


def migrated(root, cid, env):
    folder = root / "packages/database/prisma/migrations"
    expected = sorted(f"{f.parent.name}|{hashlib.sha256(f.read_bytes()).hexdigest()}"
                      for f in folder.glob("*/migration.sql"))
    rows = sql(cid, env, "SELECT migration_name, checksum FROM public._prisma_migrations "
                        "WHERE rolled_back_at IS NULL AND finished_at IS NOT NULL "
                        "UNION ALL SELECT 'unfinished', '' FROM public._prisma_migrations "
                        "WHERE rolled_back_at IS NULL AND finished_at IS NULL")
    return bool(expected) and sorted(rows.splitlines()) == expected


def healthy(sock, host, service=None):
    sock.sendall(f"GET /healthz HTTP/1.1\r\nHost: {host}\r\nConnection: close\r\n\r\n".encode("ascii"))
    with http.client.HTTPResponse(sock) as response:
        response.begin()
        if response.status != 200:
            return False
        body = json.loads(response.read(4096))
        return isinstance(body, dict) and body.get("status") == "ok" and (not service or body.get("service") == service)


def agent(root, env):
    path = Path(env.get("ZCLOUD_AGENT_DIR", root / ".agent")) / "agent.sock"
    if not path.is_absolute() or not path.is_socket():
        return False
    with socket.socket(socket.AF_UNIX) as sock:
        sock.settimeout(TIMEOUT)
        sock.connect(str(path))
        return healthy(sock, "localhost")


def runtime(cid, env):
    image = env["ZCLOUD_WHATSAPP_IMAGE_ID"]
    if not re.fullmatch(r"sha256:[0-9a-f]{64}", image):
        return False
    # Compare inside Docker. Do not request a dump of the agent environment.
    check = '{{range .Config.Env}}{{if eq . "ZCLOUD_WHATSAPP_IMAGE_ID=' + image + '"}}yes{{end}}{{end}}'
    return (run("docker", "image", "inspect", "--format", "{{.Id}}", image) == image and
            run("docker", "inspect", "--type=container", "--format", check, cid) == "yes")


def xfs(env):
    pool = Path(env["ZCLOUD_XFS_STORAGE_DIR"])
    if not pool.is_absolute() or pool.resolve() != pool:
        return False
    kind, options = run("findmnt", "-nro", "FSTYPE,OPTIONS", "-M", str(pool)).split()
    flags = set(options.split(","))
    return (kind == "xfs" and "rw" in flags and bool(flags & {"pquota", "prjquota"}) and
            not flags.intersection({"pqnoenforce", "noquota", "ro"}) and
            {"nodev", "nosuid", "noexec"} <= flags and os.statvfs(pool).f_bavail > 0)


BLOCKED_NETS = ("0.0.0.0/8", "10.0.0.0/8", "100.64.0.0/10", "127.0.0.0/8", "169.254.0.0/16",
                "172.16.0.0/12", "192.0.0.0/24", "192.168.0.0/16", "198.18.0.0/15", "224.0.0.0/4", "240.0.0.0/4")


def firewall(ipv6=False):
    lines = run("ip6tables-save" if ipv6 else "iptables-save", "-t", "filter").splitlines()
    if ipv6:
        expected = ["-A FORWARD -j ZCLOUD-EGRESS6", "-A INPUT -j ZCLOUD-HOST6",
                    "-A ZCLOUD-EGRESS6 -i zcb+ -j DROP", "-A ZCLOUD-HOST6 -i zcb+ -j DROP"]
    else:
        expected = ["-A FORWARD -j DOCKER-USER", "-A DOCKER-USER -j ZCLOUD-EGRESS",
                    "-A INPUT -j ZCLOUD-HOST", "-A ZCLOUD-HOST -i zcb+ -j DROP"]
        expected += [f"-A ZCLOUD-EGRESS -d {net} -i zcb+ -j DROP" for net in BLOCKED_NETS]
    # iptables-save may print the destination before or after the interface.
    rules = {re.sub(r" -i zcb\+ -d (\S+) ", r" -d \1 -i zcb+ ", line) for line in lines}
    if not set(expected) <= rules:
        return False
    for jump in expected:
        if " -i " in jump:
            continue
        prefix = jump.split(" -j ")[0] + " "
        for line in lines:
            if line == jump:
                break
            if line in (prefix + "-j ACCEPT", prefix + "-j RETURN"):
                return False
    return not any(line.startswith(("-A ZCLOUD-EGRESS", "-A ZCLOUD-HOST")) and line.endswith((" -j ACCEPT", " -j RETURN"))
                   for line in lines)


def backup(root, directory, hours):
    if directory is None:
        if not BACKUP_CONF.exists():
            return "WARN", "Lokasi backup belum diketahui. Gunakan --backup-dir."
        conf = settings(BACKUP_CONF)
        if Path(conf["ZCLOUD_BACKUP_DEPLOYMENT"]).resolve() != root:
            return "WARN", "Konfigurasi backup milik deployment lain. Gunakan --backup-dir."
        directory = Path(conf["ZCLOUD_BACKUP_DIR"])
        hours = hours or int(conf.get("ZCLOUD_BACKUP_MAX_HOURS", "26"))
    hours = hours or 26
    if not 1 <= hours <= 10000 or not directory.is_absolute() or directory.resolve() != directory:
        raise ValueError
    newest = None
    now = time.time()
    for folder in (directory, directory / "sent", directory / "pending"):
        if folder != directory and not folder.exists():
            continue
        parent = folder.lstat()
        if not stat.S_ISDIR(parent.st_mode) or parent.st_uid != os.geteuid() or parent.st_mode & 0o022:
            raise ValueError
        for item in folder.iterdir():
            name = re.fullmatch(r"zcloud-(\d{8}T\d{6}Z)-[A-Za-z0-9]{8}(?:-[0-9a-f]{64})?\.tar\.age", item.name)
            if not name:
                continue
            info = item.lstat()
            if not stat.S_ISREG(info.st_mode) or info.st_uid != os.geteuid() or info.st_mode & 0o077:
                raise ValueError
            with item.open("rb") as archive:
                if archive.readline(32) != b"age-encryption.org/v1\n":
                    raise ValueError
            stamp = datetime.strptime(name[1], "%Y%m%dT%H%M%SZ").replace(tzinfo=timezone.utc).timestamp()
            if stamp > now:
                return "FAIL", "Waktu backup berada di masa depan. Periksa jam dan nama arsip."
            newest = max(newest or (0, False), (stamp, folder == directory / "pending"))
    if not newest:
        return "FAIL", "Arsip backup terenkripsi tidak ditemukan."
    if now - newest[0] > hours * 3600:
        return "FAIL", "Backup terbaru melewati batas umur. Periksa job snapshot."
    if newest[1]:
        return "WARN", "Backup terbaru masih di antrean. Periksa job sync."
    return "OK", "Umur arsip lokal masih dalam batas."


def endpoint(env, report):
    site = env.get("ZCLOUD_SITE", ":80")
    local = site == ":80"
    if local:
        public = env.get("ZCLOUD_BIND", "127.0.0.1") != "127.0.0.1"
        report["tls"] = ("WARN", "HTTP publik. Gunakan domain HTTPS untuk akses akun.") if public else (
            "SKIP", "Akses HTTP lokal.")
    else:
        report["tls"] = "FAIL", "Periksa sertifikat, nama domain dan port HTTPS Caddy."
    report["healthz"] = "FAIL", "Periksa rute Caddy ke /healthz dan koneksi database API."
    try:
        port = int(env["ZCLOUD_HTTP_PORT"]) if local else 443
        if not 1 <= port <= 65535:
            return
        if not local and not re.fullmatch(r"(?:[a-zA-Z0-9-]{1,63}\.)+[a-zA-Z]{2,63}", site):
            return
        with socket.create_connection(("127.0.0.1", port), timeout=TIMEOUT) as conn:
            if local:
                ok = healthy(conn, "127.0.0.1", "zcloud-api")
            else:
                with ssl.create_default_context().wrap_socket(conn, server_hostname=site) as tls:
                    remaining = ssl.cert_time_to_seconds(tls.getpeercert()["notAfter"]) - time.time()
                    report["tls"] = (("WARN", "Sertifikat kedaluwarsa dalam 14 hari. Periksa pembaruan Caddy.")
                                     if remaining <= 14 * 86400 else ("OK", "Sertifikat HTTPS valid."))
                    ok = healthy(tls, site, "zcloud-api")
        if ok:
            report["healthz"] = "OK", "Caddy dan API menjawab /healthz."
    except BLOCKED:
        pass  # Keep the failure for the step that did not finish.


def diagnose(root, directory=None, hours=None):
    report = {}

    def check(name, probe, error, success="Pemeriksaan lulus."):
        try:
            if probe():
                report[name] = "OK", success
                return True
        except BLOCKED:
            pass
        report[name] = "FAIL", error
        return False

    try:
        root = root.resolve(strict=True)
        if (not (root / ".zcloud-install").is_file() or not (root / "compose.yml").is_file()
                or any((root / name).exists() for name in (".restore-incomplete", ".restore-ready"))):
            raise ValueError
        env = settings(root / ".env")
        mode = env.get("ZCLOUD_MODE", "whatsapp")
        if mode not in ("panel", "demo", "whatsapp"):
            raise ValueError
    except BLOCKED:
        return {"config": ("FAIL", "Periksa direktori instalasi, status restore, pemilik dan izin privat .env.")}

    hosting = mode == "whatsapp"
    check("config", lambda: env.get("POSTGRES_PASSWORD") and
          re.fullmatch("[a-fA-F0-9]{64}", env.get("ZCLOUD_AUTH_ENCRYPTION_KEY", "")),
          "Periksa konfigurasi PostgreSQL dan kunci enkripsi. Jangan buat ulang kunci.", f"Mode {mode}.")
    try:
        report["backup"] = (backup(root, directory, hours) if hosting or directory else
                            ("SKIP", "Backup node tidak berlaku untuk panel atau demo."))
    except BLOCKED:
        report["backup"] = "FAIL", "Periksa lokasi, izin dan nama arsip backup."

    if hosting:
        check("xfs", lambda: xfs(env), "Periksa mount XFS, prjquota, opsi isolasi dan ruang kosong.")
        check("firewall", firewall, "Periksa rantai IPv4 DOCKER-USER, ZCLOUD-EGRESS dan ZCLOUD-HOST.")
        ipv6 = Path("/proc/net/if_inet6")
        if ipv6.is_file() and ipv6.read_text().strip():
            check("firewall6", lambda: firewall(True), "Periksa rantai IPv6 ZCLOUD-EGRESS6 dan ZCLOUD-HOST6.")
        check("agent", lambda: agent(root, env), "Periksa socket lokal dan respons /healthz agent.")
    else:
        for name in HOST_CHECKS:
            report[name] = "SKIP", "Tidak diperlukan pada mode ini."

    if not check("docker", lambda: run("docker", "version", "--format", "{{.Server.Version}}"),
                 "Periksa Docker Engine lokal dan akses ke socket Docker."):
        return report
    check("compose", lambda: compose_ok(hosting),
          "Periksa Docker Compose. Panel dan demo memerlukan minimal v2.24.4.")
    try:
        ids = containers(root)
    except BLOCKED:
        report["containers"] = "FAIL", "Periksa identitas dan duplikasi layanan Compose."
        return report
    services = ["postgres", "api", "web", "proxy"]
    if hosting:
        services.append("agent")
        check("runtime", lambda: runtime(ids["agent"], env),
              "Periksa ID image WhatsApp yang divalidasi installer dan dipakai agent.")
    elif "agent" in ids:
        report["agent"] = "FAIL", "Ada container agent pada mode tanpa hosting."
    for name in services:
        check("container." + name, lambda: service_ok(ids[name], name),
              f"Periksa status dan healthcheck container {name}.")
    if check("database", lambda: sql(ids["postgres"], env, "SELECT 1") == "1",
             "Periksa akses PostgreSQL dan nama database."):
        check("migrations", lambda: migrated(root, ids["postgres"], env),
              "Periksa migrasi Prisma yang tertunda, gagal atau berbeda checksum.")
    else:
        report["migrations"] = "SKIP", "PostgreSQL belum dapat diperiksa."
    if "proxy" in ids:
        endpoint(env, report)
    return report


class Parser(argparse.ArgumentParser):
    def error(self, message):
        self.exit(64, "Opsi tidak valid. Lihat doctor.sh --help.\n")


def main():
    parser = Parser(prog="doctor.sh", description="Diagnosis lokal zCloud tanpa perubahan layanan.", allow_abbrev=False)
    parser.add_argument("--dir", type=Path, default=Path("/opt/zcloud"), help="Direktori deployment.")
    parser.add_argument("--backup-dir", type=Path, help="Direktori absolut arsip atau antrean backup.")
    parser.add_argument("--max-hours", type=int, help="Batas umur backup dalam jam (1–10000).")
    parser.add_argument("--json", action="store_true", help="Cetak laporan JSON.")
    args = parser.parse_args()
    if ((args.max_hours is not None and not 1 <= args.max_hours <= 10000)
            or (args.backup_dir and not args.backup_dir.is_absolute())):
        parser.error("")
    try:
        report = diagnose(args.dir, args.backup_dir, args.max_hours)
    except Exception:
        # Paths, exception strings and command output can contain private data.
        report = {"doctor": ("FAIL", "Diagnosis terhenti. Periksa izin dan dependensi lokal.")}
    code = max(CODES[status] for status, _ in report.values())
    if args.json:
        print(json.dumps({"exitCode": code, "checks": {
            key: {"status": status, "message": message} for key, (status, message) in report.items()}}))
    else:
        for key, (status, message) in report.items():
            print(f"{status:4}  {key:20}  {message}")
    return code


if __name__ == "__main__":
    sys.exit(main())
