"""Diagnostic contracts. Only temporary files and a loopback TLS listener are real here."""
from contextlib import redirect_stdout
import hashlib
from http.server import BaseHTTPRequestHandler, HTTPServer
import importlib.util
import io
import json
from pathlib import Path
import secrets
import socket
import ssl
import subprocess
import sys
import tempfile
import threading
import time
import unittest
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[1]
spec = importlib.util.spec_from_file_location("diagnostic", ROOT / "infra/doctor.py")
doc = importlib.util.module_from_spec(spec)
spec.loader.exec_module(doc)


class DoctorTest(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name).resolve()
        self.marker = secrets.token_hex(12)
        self.env = self.root / ".env"
        self.env.write_text(f"POSTGRES_PASSWORD={self.marker}\nZCLOUD_AUTH_ENCRYPTION_KEY={secrets.token_hex(32)}\n"
                            f"DUMMY=$(touch {self.root}/executed)\n")
        self.env.chmod(0o600)
        for name in (".zcloud-install", "compose.yml"):
            (self.root / name).touch()
        self.conf = self.root / "backup.conf"
        self.enterContext(patch.object(doc, "BACKUP_CONF", self.conf))

    def test_cli_errors_are_redacted(self):
        self.env.chmod(0o644)
        for args, code in [([], 2), (["--json"], 2), (["--max-hours", "0"], 64), (["--" + self.marker], 64)]:
            result = subprocess.run(["bash", ROOT / "doctor.sh", "--dir", self.root, *args],
                                    text=True, capture_output=True)
            self.assertEqual(result.returncode, code)
            self.assertNotIn(self.marker, result.stdout + result.stderr)
            self.assertNotIn(str(self.root), result.stdout + result.stderr)
            if args == ["--json"]:
                self.assertEqual(json.loads(result.stdout)["checks"]["config"]["status"], "FAIL")

    def test_failures_and_secrets(self):
        before = self.env.read_bytes()
        with patch.object(doc, "run", side_effect=PermissionError(self.marker)), \
                patch.object(sys, "argv", ["doctor.sh", "--dir", str(self.root)]), redirect_stdout(io.StringIO()) as out:
            self.assertEqual(doc.main(), 2)
        self.assertIn("FAIL  docker", out.getvalue())
        self.assertNotIn(self.marker, out.getvalue())
        self.assertFalse((self.root / "executed").exists())
        self.assertEqual(self.env.read_bytes(), before)
        (self.root / ".restore-incomplete").touch()
        self.assertEqual(list(doc.diagnose(self.root)), ["config"])

    def test_hosting_status(self):
        ids = {name: "a" * 64 for name in ("postgres", "api", "web", "proxy", "agent")}
        for name in ("agent", "runtime", "migrated", "xfs", "firewall", "service_ok"):
            self.enterContext(patch.object(doc, name, return_value=True))
        self.enterContext(patch.object(doc, "containers", return_value=ids))
        self.enterContext(patch.object(doc, "endpoint"))
        self.enterContext(patch.object(doc, "run", return_value="2.40.3"))
        sql = self.enterContext(patch.object(doc, "sql", return_value="1"))

        def report(code):
            with patch.object(sys, "argv", ["doctor.sh", "--dir", str(self.root), "--json"]), \
                    redirect_stdout(io.StringIO()) as out:
                self.assertEqual(doc.main(), code)
            self.assertNotIn(self.marker, out.getvalue())
            result = json.loads(out.getvalue())
            self.assertEqual(result["exitCode"], code)
            return {k: v["status"] for k, v in result["checks"].items()}

        self.assertEqual(report(1)["backup"], "WARN")
        self.archive()
        self.conf.write_text(f"ZCLOUD_BACKUP_DEPLOYMENT={self.root}\nZCLOUD_BACKUP_DIR={self.root}\n")
        self.conf.chmod(0o600)
        self.assertEqual(set(report(0).values()), {"OK"})
        doc.agent.return_value = False
        doc.runtime.return_value = False
        sql.side_effect = subprocess.TimeoutExpired(self.marker, 1)
        result = report(2)
        for name in ("agent", "runtime", "database"):
            self.assertEqual(result[name], "FAIL")
        self.assertEqual(result["migrations"], "SKIP")

    def test_docker_selection(self):
        cid = "b" * 64
        with patch.object(doc, "run", return_value=f"{cid} api True\n{cid} api False") as run:
            self.assertEqual(doc.containers(self.root), {"api": cid})
            self.assertIn(f"label=com.docker.compose.project.working_dir={self.root}", run.call_args.args)
            run.return_value = f"{cid} api False\n{cid} api False"
            with self.assertRaises(ValueError):
                doc.containers(self.root)
            run.return_value = "running unhealthy"
            self.assertFalse(doc.service_ok(cid, "api"))
            run.return_value = "running none"
            self.assertTrue(doc.service_ok(cid, "proxy"))
            self.assertFalse(doc.service_ok(cid, "agent"))
            run.return_value = "2.24.3"
            self.assertFalse(doc.compose_ok(False))
            run.return_value = "v2.24.4+ds1"
            self.assertTrue(doc.compose_ok(False))

    def test_migration_checksum_and_read_only(self):
        folder = self.root / "packages/database/prisma/migrations/qa"
        folder.mkdir(parents=True)
        data = b"SELECT 1;\n"
        (folder / "migration.sql").write_bytes(data)
        row = "qa|" + hashlib.sha256(data).hexdigest()
        with patch.object(doc, "run", return_value=row) as run:
            self.assertTrue(doc.migrated(self.root, "cid", {}))
            self.assertIn("default_transaction_read_only=on", " ".join(run.call_args.args))
            self.assertTrue(run.call_args.args[-1].startswith("SELECT "))
            for rows in ("", "qa|wrong", row + "\nunfinished|", row + "\nunknown|", row + "\n" + row):
                run.return_value = rows
                self.assertFalse(doc.migrated(self.root, "cid", {}))
            with self.assertRaises(ValueError):
                doc.sql("cid", {"POSTGRES_DB": "invalid database"}, "SELECT 1")

    def archive(self, folder="", age=0):
        stamp = time.strftime("%Y%m%dT%H%M%SZ", time.gmtime(time.time() - age))
        suffix = "-" + "a" * 64 if folder == "sent" else ""
        path = self.root / folder / f"zcloud-{stamp}-abcdefgh{suffix}.tar.age"
        path.parent.mkdir(mode=0o700, exist_ok=True)
        path.write_bytes(b"age-encryption.org/v1\nsynthetic\n")
        path.chmod(0o600)
        return path

    def test_backup_age(self):
        def status(hours=None):
            return doc.backup(self.root, self.root, hours)[0]
        self.assertEqual(status(), "FAIL")
        self.archive("sent", 27 * 3600)
        self.assertEqual(status(), "FAIL")
        self.assertEqual(status(48), "OK")
        self.archive("pending", 60)
        self.assertEqual(status(), "WARN")
        self.archive("sent")
        self.assertEqual(status(), "OK")
        self.archive(age=-3600)
        self.assertEqual(status(), "FAIL")

    def test_backup_invalid(self):
        item = self.archive()
        item.chmod(0o644)
        with self.assertRaises(ValueError):
            doc.backup(self.root, self.root, None)
        item.chmod(0o600)
        item.write_bytes(b"not age")
        with self.assertRaises(ValueError):
            doc.backup(self.root, self.root, None)
        item.unlink()
        item.symlink_to(self.env)
        with self.assertRaises(ValueError):
            doc.backup(self.root, self.root, None)

    def test_backup_rejects_group_writable_queue(self):
        self.archive("pending").parent.chmod(0o770)
        with self.assertRaises(ValueError):
            doc.backup(self.root, self.root, None)

    def test_xfs(self):
        with patch.object(doc, "run") as run:
            for flags in ("rw,nodev,nosuid,noexec,prjquota", "rw,nodev,nosuid,noexec,pquota"):
                for options, ok in [(flags, True), (flags + ",pqnoenforce", False), ("rw", False),
                                    (flags.replace("noexec", "exec"), False), (flags.replace("rw", "ro"), False)]:
                    run.return_value = "xfs " + options
                    self.assertEqual(doc.xfs({"ZCLOUD_XFS_STORAGE_DIR": str(self.root)}), ok)

    def test_firewall(self):
        v4 = ["-A FORWARD -j DOCKER-USER", "-A DOCKER-USER -j ZCLOUD-EGRESS",
              "-A INPUT -j ZCLOUD-HOST", "-A ZCLOUD-HOST -i zcb+ -j DROP"]
        v4 += [f"-A ZCLOUD-EGRESS -i zcb+ -d {net} -j DROP" for net in doc.BLOCKED_NETS]
        v6 = ["-A FORWARD -j ZCLOUD-EGRESS6", "-A INPUT -j ZCLOUD-HOST6",
              "-A ZCLOUD-EGRESS6 -i zcb+ -j DROP", "-A ZCLOUD-HOST6 -i zcb+ -j DROP"]
        for ipv6, rules in [(False, v4), (True, v6)]:
            with patch.object(doc, "run", return_value="\n".join(rules)) as run:
                self.assertTrue(doc.firewall(ipv6))
                run.return_value = "-A INPUT -j ACCEPT\n" + run.return_value
                self.assertFalse(doc.firewall(ipv6))
                run.return_value = "\n".join(rules[:-1])
                self.assertFalse(doc.firewall(ipv6))

    def test_tls_local(self):
        class Health(BaseHTTPRequestHandler):
            def do_GET(self):
                self.send_response(200)
                self.end_headers()
                self.wfile.write(b'{"status":"ok","service":"zcloud-api"}')

            def log_message(self, *args):
                pass

        cert, key = self.root / "cert.pem", self.root / "key.pem"
        domain = "qa.example.test"
        connect = socket.create_connection
        for days, expected in ((30, "OK"), (2, "WARN")):
            subprocess.run(["openssl", "req", "-x509", "-newkey", "rsa:2048", "-nodes", "-days", str(days),
                            "-subj", "/CN=" + domain, "-addext", "subjectAltName=DNS:" + domain,
                            "-keyout", key, "-out", cert], capture_output=True, check=True)
            client = ssl.create_default_context(cafile=cert)
            context = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
            context.load_cert_chain(cert, key)
            with HTTPServer(("127.0.0.1", 0), Health) as server:
                server.socket = context.wrap_socket(server.socket, server_side=True)
                thread = threading.Thread(target=server.serve_forever, args=(0.05,), daemon=True)
                thread.start()
                try:
                    with patch.object(doc.ssl, "create_default_context", return_value=client), \
                            patch.object(doc.socket, "create_connection",
                                         side_effect=lambda addr, timeout: connect(server.server_address, timeout)) as dial:
                        for site, tls, health in ((domain, expected, "OK"), ("wrong.example.test", "FAIL", "FAIL")):
                            result = {}
                            doc.endpoint({"ZCLOUD_SITE": site}, result)
                            dial.assert_called_with(("127.0.0.1", 443), timeout=doc.TIMEOUT)
                            self.assertEqual(result["tls"][0], tls)
                            self.assertEqual(result["healthz"][0], health)
                finally:
                    server.shutdown()
                    thread.join()


if __name__ == "__main__":
    unittest.main()
