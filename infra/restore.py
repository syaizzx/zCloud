"""Offline validation and private staging only. Never run commands from a backup."""
import argparse
import base64
import contextlib
import ctypes
import gzip
import hashlib
import os
from pathlib import Path
import re
import runpy
import shutil
import sqlite3
import subprocess
import sys
import tarfile
import tempfile
import zlib


class Invalid(Exception):
    pass


def require(condition, reason):
    if not condition:
        raise Invalid(reason)


BASE = {".env", "node-scope.txt", "postgres.dump", "node.sqlite", "volumes.txt"}
VOLUME = re.compile(r"zc-([a-f0-9]{32})-([a-z0-9][a-z0-9-]{0,31})-session")
MIB = 1024 ** 2


def check_space(path, required):
    require(shutil.disk_usage(path).free >= required + 64 * MIB,
            "Ruang kerja tidak cukup. Sisakan sedikitnya 64 MiB di luar kebutuhan arsip.")


def unpack(stream, stage):
    # The outer tar is uncompressed. Do not trust paths, links or archive modes.
    size = os.fstat(stream.fileno()).st_size
    require(size >= 1024 and size % 512 == 0, "Ukuran tar tidak valid.")
    seen = set()
    (stage / "volumes").mkdir(mode=0o700)
    with tarfile.open(fileobj=stream, mode="r:") as archive:
        for member in archive:
            name = member.name.removeprefix("./")
            require(name not in seen and len(seen) < 100000, "Entri ganda atau terlalu banyak.")
            seen.add(name)
            if member.isdir() and name in (".", "volumes"):
                continue
            volume = name.startswith("volumes/") and name.endswith(".tar.gz") and VOLUME.fullmatch(name[8:-7])
            require(member.isreg() and not member.issparse() and
                    (volume or name in BASE | {"FORMAT", "COMPLETE", "SHA256SUMS"}),
                    "Tipe atau lokasi file arsip tidak diizinkan.")
            require(0 <= member.size <= size - member.offset_data, "Panjang entri tidak valid.")
            if not volume and name not in ("postgres.dump", "node.sqlite"):
                require(member.size <= 16 * MIB, "Metadata terlalu besar.")
            check_space(stage, member.size)
            with archive.extractfile(member) as src, (stage / name).open("xb") as dst:
                shutil.copyfileobj(src, dst)
        stream.seek(archive.offset)
        require(stream.read(1024) == bytes(1024), "Penutup arsip tidak lengkap.")
        while chunk := stream.read(MIB):
            require(not any(chunk), "Ada data tambahan setelah arsip.")
    require(BASE | {"COMPLETE", "SHA256SUMS"} <= seen, "Komponen backup tidak lengkap.")
    require((stage / "COMPLETE").stat().st_size == 0, "Penanda COMPLETE tidak valid.")
    return seen - {".", "volumes", "COMPLETE", "SHA256SUMS"}


def verify_checksums(stage, names):
    pending = names.copy()
    for line in (stage / "SHA256SUMS").read_text("ascii").splitlines():
        expected, _, name = line.partition("  ")
        require(name in pending and re.fullmatch("[a-f0-9]{64}", expected), "Manifest checksum tidak valid.")
        pending.remove(name)
        with (stage / name).open("rb") as stream:
            require(hashlib.file_digest(stream, "sha256").hexdigest() == expected, "Checksum tidak cocok.")
    require(not pending, "Manifest checksum tidak mencakup seluruh file.")


def check_volume(path, available):
    # No extraction here. Limit the expanded data and reject special files.
    entries = set()
    with gzip.open(path, "rb") as stream, tarfile.open(fileobj=stream, mode="r|") as archive:
        for member in archive:
            name = member.name.removeprefix("./")
            require((name == "." and member.isdir()) or
                    all(part not in ("", ".", "..") for part in name.split("/")),
                    "Lokasi file di volume tidak aman.")
            require(name not in entries and len(entries) < 500000 and
                    (member.isdir() or member.isreg()) and not member.issparse(),
                    "Volume berisi entri ganda, link atau tipe file yang tidak didukung.")
            entries.add(name)
            require(0 <= member.size and member.offset_data + member.size <= available,
                    "Ruang untuk isi volume tidak cukup.")
        # The streaming tar reader consumed the first zero block and may have
        # buffered more gzip output. Drain that reader, not its underlying file.
        reader = archive.fileobj
        require(reader.tell() == archive.offset + 512 and reader.read(512) == bytes(512),
                "Penutup tar volume tidak lengkap.")
        while chunk := reader.read(MIB):
            require(not any(chunk), "Ada data tambahan setelah arsip volume.")
            require(reader.tell() <= available, "Isi volume melebihi ruang tersedia.")
        return reader.tell()


def validate(stage, names):
    verify_checksums(stage, names)
    version = 0
    if "FORMAT" in names:
        require((stage / "FORMAT").read_bytes() == b"zcloud-backup-v1\n", "Versi backup tidak didukung.")
        version = 1
    keys = [line for line in (stage / ".env").read_bytes().splitlines()
            if re.match(rb"\s*(?:export\s+)?ZCLOUD_AUTH_ENCRYPTION_KEY\s*=", line)]
    require(len(keys) == 1 and re.fullmatch(rb"ZCLOUD_AUTH_ENCRYPTION_KEY=[A-Fa-f0-9]{64}", keys[0]),
            "Kunci enkripsi panel tidak ada, ganda atau salah format.")
    with (stage / "postgres.dump").open("rb") as dump:
        require(dump.read(5) == b"PGDMP", "Format dump PostgreSQL tidak dikenali.")
    scope = (stage / "node-scope.txt").read_text("ascii").strip()
    require(re.fullmatch("[0-9a-f]{32}", scope), "Scope node tidak valid.")
    volumes = (stage / "volumes.txt").read_text("ascii").splitlines()
    require(len(volumes) == len(set(volumes)), "Volume ganda.")
    require({f"volumes/{v}.tar.gz" for v in volumes} == {n for n in names if n.startswith("volumes/")},
            "Daftar dan arsip volume tidak cocok.")
    for volume in volumes:
        match = VOLUME.fullmatch(volume)
        require(match and match[1] == scope, "Volume milik scope lain.")
    uri = (stage / "node.sqlite").as_uri() + "?mode=ro&immutable=1"
    with contextlib.closing(sqlite3.connect(uri, uri=True)) as db:
        db.execute("PRAGMA trusted_schema=OFF")
        require(db.execute("PRAGMA integrity_check").fetchone() == ("ok",)
                and not db.execute("PRAGMA foreign_key_check").fetchone(), "SQLite tidak utuh.")
        require(db.execute("SELECT scope FROM node").fetchall() == [(scope,)], "Scope SQLite berbeda.")
        expected = set()
        for identifier, runtime, secret in db.execute(
                "SELECT i.id, i.runtime, k.secret FROM instances i LEFT JOIN session_keys k ON k.instance_id=i.id"):
            expected.add(f"zc-{scope}-{identifier}-session")
            if runtime == "whatsapp":
                require(secret and len(base64.b64decode(secret, validate=True)) == 32, "Kunci sesi tidak valid.")
        require(expected == set(volumes), "Inventaris SQLite dan volume berbeda.")
    available = shutil.disk_usage(stage).free - 64 * MIB
    for volume in volumes:
        available -= check_volume(stage / "volumes" / (volume + ".tar.gz"), available)
        require(available >= 0, "Ruang untuk volume tidak cukup.")
    return version, len(volumes)


def publish(stage, target):
    # Ubuntu renameat2(RENAME_NOREPLACE) also protects against a target created mid-check.
    libc = ctypes.CDLL(None, use_errno=True)
    result = libc.renameat2(-100, os.fsencode(stage), -100, os.fsencode(target), 1)
    require(result == 0, "Tidak dapat menerbitkan direktori baru tanpa menimpa data.")


def main():
    parser = argparse.ArgumentParser(description="Periksa atau siapkan arsip tanpa mengaktifkan deployment.")
    parser.add_argument("archive", type=Path)
    parser.add_argument("--identity", type=Path, required=True)
    mode = parser.add_mutually_exclusive_group(required=True)
    mode.add_argument("--check", action="store_true", help="Hapus hasil pemeriksaan setelah selesai")
    mode.add_argument("--prepare", type=Path, metavar="DIR", help="Simpan hasil di folder baru khusus pemulihan")
    mode.add_argument("--recover", type=Path, metavar="DIR", help="Pulihkan data ke deployment baru tanpa aktivasi")
    parser.add_argument("--storage", type=Path, metavar="XFS", help="Mount XFS kosong untuk --recover")
    args = parser.parse_args()
    require(bool(args.recover) == bool(args.storage), "Gunakan --recover dan --storage bersama.")
    if args.recover:
        require(os.geteuid() == 0, "Pemulihan Docker memerlukan sudo.")
    require(sys.version_info >= (3, 11), "Gunakan Python 3.11 atau lebih baru.")
    require(shutil.which("age"), "Instal age terlebih dahulu.")
    require(args.archive.is_file() and args.identity.is_file(), "Arsip atau identitas tidak ditemukan.")
    require(not args.identity.stat().st_mode & 0o077, "Batasi izin file identitas dengan chmod 600.")
    target = args.prepare or args.recover
    if target:
        require(not os.path.lexists(target), "Target sudah ada. Pilih folder pemulihan baru.")
        parent = target.parent.resolve(strict=True)
        require(not parent.stat().st_mode & 0o022, "Gunakan direktori induk privat.")
        require(not any((p / ".zcloud-install").exists() for p in [parent, *parent.parents]),
                "Target berada di dalam deployment.")
        target = parent / target.name
    else:
        parent = Path(tempfile.gettempdir()).resolve()
    check_space(parent, 2 * args.archive.stat().st_size)
    with tempfile.TemporaryDirectory(dir=parent, prefix=".zc-restore-") as work:
        stage = Path(work) / "data"
        stage.mkdir(mode=0o700)
        with tempfile.TemporaryFile(dir=work) as plain:
            result = subprocess.run(["age", "-d", "-i", str(args.identity.resolve()), str(args.archive.resolve())],
                                    stdin=subprocess.DEVNULL, stdout=plain, stderr=subprocess.DEVNULL)
            require(result.returncode == 0, "Dekripsi gagal. Periksa identitas dan keutuhan arsip.")
            plain.seek(0)
            names = unpack(plain, stage)
        version, count = validate(stage, names)
        if args.recover:
            recover = runpy.run_path(str(Path(__file__).with_name("recover.py")))["recover"]
            try:
                recover(stage, target, args.storage, require)
            except subprocess.CalledProcessError:
                raise Invalid("Perintah pemulihan gagal. Periksa tahap terakhir dan panduan pemulihan.") from None
            print("Data dipulihkan. Node pengganti belum diaktifkan.")
            return
        if target:
            publish(stage, target)
        print(f"Arsip valid (format v{version}, {count} volume).")
        print("Berkas disiapkan. Deployment belum diaktifkan." if target else "Pemeriksaan selesai tanpa aktivasi.")


if __name__ == "__main__":
    os.umask(0o077)
    try:
        main()
    except Invalid as error:
        sys.exit(f"zCloud restore: {error}")
    except (OSError, ValueError, EOFError, zlib.error, tarfile.TarError, sqlite3.Error) as error:
        sys.exit(f"zCloud restore: gagal membaca atau memvalidasi arsip ({type(error).__name__}).")
