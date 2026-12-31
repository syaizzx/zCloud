"""One local monitoring pass. No outbound traffic except an optional operator hook."""
import argparse
import fcntl
import os
from pathlib import Path
import re
import runpy
import stat
import subprocess
import sys
import time

doctor = runpy.run_path(str(Path(__file__).resolve().with_name("doctor.py")))
run = doctor["run"]
errors = doctor["BLOCKED"]


def metrics(root, hosting):
    cid = doctor["containers"](root)["api"]
    raw = run("docker", "exec", cid, "wget", "-q", "-Y", "off", "-T", "4", "-O", "-",
              "http://127.0.0.1:4000/internal/metrics")
    required = {"database", "provisioning"}
    if hosting:
        required.add("agent")
    values = {}
    for line in raw.splitlines():
        match = re.fullmatch(r"zcloud_(database|provisioning|agent)_up ([01])", line)
        if match:
            if match[1] in values:
                raise ValueError
            values[match[1]] = match[2] == "1"
    if set(values) != required:
        raise ValueError
    return values


def disk_ok(root, pool, minimum):
    for path in (root, pool):
        if path is None:
            continue
        if not path.is_absolute() or path.resolve() != path:
            return False
        stats = os.statvfs(path)
        if stats.f_bavail * stats.f_frsize < minimum * 1024 * 1024:
            return False
    return True


def collect(args):
    root = args.dir.resolve(strict=True)
    if not (root / ".zcloud-install").is_file():
        raise ValueError
    env = doctor["settings"](root / ".env")
    hosting = env.get("ZCLOUD_MODE", "whatsapp") == "whatsapp"
    try:
        result = {"api": True, **metrics(root, hosting)}
    except errors:
        # Missing data is not a recovery for a previously failing dependency.
        result = {"api": False}
    try:
        pool = Path(env["ZCLOUD_XFS_STORAGE_DIR"]) if hosting else None
        result["disk"] = (not hosting or doctor["xfs"](env)) and disk_ok(root, pool, args.min_free_mib)
    except errors:
        result["disk"] = False
    if hosting or args.backup_dir:
        try:
            directory = args.backup_dir
            hours = args.max_hours
            if directory is None:
                config = doctor["settings"](doctor["BACKUP_CONF"])
                if Path(config["ZCLOUD_BACKUP_DEPLOYMENT"]).resolve() != root:
                    raise ValueError
                directory = Path(config["ZCLOUD_BACKUP_DIR"])
                hours = hours or int(config.get("ZCLOUD_BACKUP_MAX_HOURS", "26"))
            status, _ = doctor["backup"](root, directory, hours)
            # A fresh snapshot waiting for the next sync is normal.
            result["backup"] = status != "FAIL" and not any(
                (directory / name).exists() for name in ("snapshot.incident", "sync.incident"))
        except errors:
            result["backup"] = False
    return result


def report(state, values, hook):
    delivery_failed = False
    for name, good in values.items():
        incident = state / (name + ".incident")
        if good and not incident.exists():
            continue
        if not good and incident.exists() and time.time() - incident.stat().st_mtime < 21600:
            continue
        event = "recovered" if good else "failed"
        print(f"zCloud monitor {name} {event}", flush=True)
        if hook:
            try:
                subprocess.run([str(hook), name, event], cwd=state, timeout=15, check=True,
                               stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
                               env={"PATH": "/usr/sbin:/usr/bin:/sbin:/bin"})
            except errors:
                print(f"zCloud monitor {name} delivery-failed", file=sys.stderr)
                delivery_failed = True
                continue
        if good:
            incident.unlink()
        else:
            incident.touch()
    if delivery_failed:
        return 2
    return 0 if all(values.values()) else 1


def main():
    parser = argparse.ArgumentParser(description="Pantau layanan zCloud satu kali.")
    parser.add_argument("--dir", type=Path, default=Path("/opt/zcloud"))
    parser.add_argument("--state-dir", type=Path, default=Path("/var/lib/zcloud-monitor"))
    parser.add_argument("--backup-dir", type=Path)
    parser.add_argument("--max-hours", type=int)
    parser.add_argument("--min-free-mib", type=int, default=512)
    parser.add_argument("--notify", type=Path)
    args = parser.parse_args()
    state = args.state_dir
    if (not state.is_absolute() or state.resolve() != state or args.min_free_mib < 1
            or (args.max_hours is not None and not 1 <= args.max_hours <= 10000)):
        raise ValueError
    state.mkdir(mode=0o700, exist_ok=True)
    for path in (state, args.notify):
        if path is None:
            continue
        info = path.lstat()
        if (not path.is_absolute() or path.resolve() != path or info.st_uid != os.geteuid()
                or info.st_mode & 0o077 or (path == args.notify and not stat.S_ISREG(info.st_mode))):
            raise ValueError
    with (state / "monitor.lock").open("a") as lock:
        fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        return report(state, collect(args), args.notify)


if __name__ == "__main__":
    os.umask(0o077)
    try:
        sys.exit(main())
    except errors:
        print("zCloud monitor: periksa konfigurasi, izin dan proses lain.", file=sys.stderr)
        sys.exit(2)
