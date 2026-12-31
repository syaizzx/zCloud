"""Offline restore regressions. All files and age identities are disposable."""
import base64
import gzip
import hashlib
import importlib.util
import io
import os
import runpy
from pathlib import Path
import sqlite3
import subprocess
import tarfile
import tempfile
import unittest
from unittest.mock import patch


REPO = Path(__file__).resolve().parents[1]
SPEC = importlib.util.spec_from_file_location("restore", REPO / "infra/restore.py")
restore = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(restore)
SCOPE = "a" * 32
VOLUME = f"zc-{SCOPE}-qa-session"
FILE = f"volumes/{VOLUME}.tar.gz"


def tar(entries, compressed=False):
    buffer = io.BytesIO()
    with tarfile.open(fileobj=buffer, mode="w:gz" if compressed else "w") as archive:
        for name, data in entries:
            member = tarfile.TarInfo(name)
            if data is None:
                member.type = tarfile.SYMTYPE
                member.linkname = "../outside"
                archive.addfile(member)
            else:
                member.size = len(data)
                archive.addfile(member, io.BytesIO(data))
    return buffer.getvalue()


class Restore(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name)
        self.target = self.root / "new"
        self.identity = self.root / "identity"
        self.archive = self.root / "backup.tar.age"
        self.keygen(self.identity)
        self.public = subprocess.check_output(["age-keygen", "-y", self.identity]).strip()
        db = sqlite3.connect(self.root / "db")
        db.executescript("""
            CREATE TABLE node(scope TEXT);
            CREATE TABLE instances(id TEXT, runtime TEXT);
            CREATE TABLE session_keys(instance_id TEXT, secret TEXT);
            INSERT INTO instances VALUES ('qa','whatsapp');
        """)
        db.execute("INSERT INTO node VALUES (?)", (SCOPE,))
        db.execute("INSERT INTO session_keys VALUES ('qa',?)", (base64.b64encode(os.urandom(32)),))
        db.commit()
        db.close()
        self.files = {
            "FORMAT": b"zcloud-backup-v1\n",
            ".env": b"ZCLOUD_AUTH_ENCRYPTION_KEY=" + os.urandom(32).hex().encode() + b"\n",
            "node-scope.txt": SCOPE.encode(), "node.sqlite": (self.root / "db").read_bytes(),
            "volumes.txt": VOLUME.encode(), FILE: tar([("./saved", b"ok")], True),
            "postgres.dump": b"PGDMP synthetic header only",
        }

    @staticmethod
    def keygen(path):
        subprocess.run(["age-keygen", "-o", path], stderr=subprocess.DEVNULL, check=True)

    def pack(self, extra=(), manifest=None, complete=True):
        if manifest is None:
            manifest = "".join(f"{hashlib.sha256(data).hexdigest()}  {name}\n"
                               for name, data in self.files.items()).encode()
        entries = list(self.files.items()) + [("SHA256SUMS", manifest), *extra]
        if complete:
            entries.append(("COMPLETE", b""))
        with self.archive.open("wb") as out:
            subprocess.run(["age", "-r", self.public], input=tar(entries), stdout=out, check=True)

    def invoke(self, key=None, check=False):
        mode = ["--check"] if check else ["--prepare", self.target]
        result = subprocess.run(["bash", REPO / "restore.sh", self.archive, "--identity", key or self.identity, *mode],
                                capture_output=True, env=dict(os.environ, TMPDIR=str(self.root)))
        self.assertNotIn(self.files[".env"].strip(), result.stdout + result.stderr)
        self.assertFalse(list(self.root.glob(".zc-restore-*")))
        return result

    def reject(self, reason, key=None):
        result = self.invoke(key)
        self.assertNotEqual(result.returncode, 0)
        self.assertIn(reason, result.stderr.decode())
        self.assertFalse(self.target.exists())

    def test_valid_and_legacy(self):
        self.pack()
        self.assertEqual(self.invoke(check=True).returncode, 0)
        self.assertFalse(self.target.exists())
        del self.files["FORMAT"]
        self.pack()
        self.assertEqual(self.invoke().returncode, 0)
        self.assertEqual(self.target.stat().st_mode & 0o777, 0o700)
        self.assertEqual((self.target / ".env").stat().st_mode & 0o777, 0o600)
        for name, data in self.files.items():
            self.assertEqual((self.target / name).read_bytes(), data)

    def test_active_target_and_symlink(self):
        self.pack()
        self.target.mkdir(mode=0o700)
        (self.target / ".zcloud-install").touch()
        (self.target / ".env").write_bytes(b"unchanged")
        self.assertNotEqual(self.invoke().returncode, 0)
        self.assertEqual((self.target / ".env").read_bytes(), b"unchanged")
        self.target = self.target / "child"
        self.reject("deployment")
        self.target = self.root / "alias"
        self.target.symlink_to(self.root / "new")
        self.assertNotEqual(self.invoke().returncode, 0)

    def test_wrong_key_and_corrupt_ciphertext(self):
        self.pack()
        wrong = self.root / "wrong"
        self.keygen(wrong)
        self.reject("Dekripsi gagal", wrong)
        self.archive.write_bytes(self.archive.read_bytes()[:-5])
        self.reject("Dekripsi gagal")

    def test_incomplete_and_checksum(self):
        self.pack(complete=False)
        self.reject("tidak lengkap")
        self.pack(manifest=b"")
        self.reject("tidak mencakup")
        self.pack(manifest=b"0" * 64 + b"  node.sqlite\n")
        self.reject("Checksum tidak cocok")

    def test_paths_links_duplicates(self):
        for entry in [("../outside", b"x"), ("link", None), (".env", b"other")]:
            self.pack(extra=[entry])
            self.reject("ganda" if entry[0] == ".env" else "tidak diizinkan")
        for entry in [("../outside", b"x"), ("/absolute", b"x"), ("link", None)]:
            self.files[FILE] = tar([entry], True)
            self.pack()
            self.reject("volume" if entry[1] else "link")
        self.assertFalse((self.root / "outside").exists())

    def test_trailing_volume_payload(self):
        self.files[FILE] += gzip.compress(b"unexpected data")
        self.pack()
        self.reject("tambahan")

    def test_metadata(self):
        for name, data, reason in [
                ("FORMAT", b"future", "Versi"),
                (".env", b"ZCLOUD_AUTH_ENCRYPTION_KEY=invalid", "Kunci"),
                (".env", self.files[".env"] * 2, "Kunci"),
                ("node-scope.txt", b"b"*32, "scope"),
                ("volumes.txt", b"", "volume"),
                ("postgres.dump", b"corrupt", "PostgreSQL"),
                ("node.sqlite", b"corrupt", "validasi")]:
            with self.subTest(name=name), patch.dict(self.files, {name: data}):
                self.pack()
                self.reject(reason)

    def test_replacement_engine(self):
        check = runpy.run_path(str(REPO / "infra/recover.py"))["check_engine"]
        info = dict(CpuCfsQuota=True, MemoryLimit=True, SwapLimit=True, PidsLimit=True,
                    NCPU=2, MemTotal=2048 * restore.MIB)
        check(info, 2000, 2048, restore.require)
        for key in ("CpuCfsQuota", "MemoryLimit", "SwapLimit", "PidsLimit"):
            with self.subTest(key=key), self.assertRaisesRegex(restore.Invalid, "cgroup"):
                check({**info, key: False}, 1500, 1024, restore.require)
        for cpu, ram in [(2001, 2048), (2000, 2049), (0, 1024), (1000, -1)]:
            with self.subTest(cpu=cpu, ram=ram), self.assertRaisesRegex(restore.Invalid, "CPU atau RAM"):
                check(info, cpu, ram, restore.require)

    def test_low_space(self):
        self.pack()
        with patch.object(restore.shutil, "disk_usage") as usage, patch("sys.argv", [
                "restore", str(self.archive), "--identity", str(self.identity), "--prepare", str(self.target)]):
            usage.return_value.free = 1
            with self.assertRaisesRegex(restore.Invalid, "Ruang"):
                restore.main()
        self.assertFalse(self.target.exists())

    def test_target_created_during_validation(self):
        stage = self.root / "stage"
        stage.mkdir()
        self.target.mkdir(mode=0o700)
        with self.assertRaises(restore.Invalid):
            restore.publish(stage, self.target)
        self.assertTrue(stage.exists())


if __name__ == "__main__":
    unittest.main(verbosity=2)
