"""Alert state and delivery tests use private temporary files only."""
from contextlib import redirect_stderr, redirect_stdout
import io
import os
from pathlib import Path
import runpy
import subprocess
import sys
import tempfile
import time
from types import SimpleNamespace
import unittest
from unittest.mock import patch

monitor = runpy.run_path(str(Path(__file__).resolve().parents[1] / "infra/monitor.py"))


class Monitor(unittest.TestCase):
    def setUp(self):
        self.state = Path(self.enterContext(tempfile.TemporaryDirectory()))
        self.hook = self.state / "notify"
        self.hook.write_text('#!/bin/sh\necho "$1 $2" >> events\n')
        self.hook.chmod(0o700)
        self.log = self.enterContext(redirect_stdout(io.StringIO()))
        self.enterContext(redirect_stderr(self.log))

    def report(self, **statuses):
        return monitor["report"](self.state, statuses, self.hook)

    def test_outage_does_not_imply_dependency_recovery(self):
        self.assertEqual(self.report(agent=False), 1)
        self.assertEqual(self.report(api=False), 1)
        self.assertEqual(self.report(api=True, agent=False), 1)
        self.assertEqual(self.report(api=True, agent=True), 0)
        self.assertEqual(self.report(api=True, agent=True), 0)
        self.assertEqual((self.state / "events").read_text().splitlines(),
                         ["agent failed", "api failed", "api recovered", "agent recovered"])

    def test_repeat_after_six_hours(self):
        self.report(disk=False)
        self.report(disk=False)
        os.utime(self.state / "disk.incident", (0, 0))
        self.report(disk=False)
        self.assertEqual((self.state / "events").read_text().splitlines(), ["disk failed"] * 2)

    def test_failed_snapshot_overrides_fresh_archive(self):
        deployment = self.state / "deployment"
        deployment.mkdir()
        (deployment / ".zcloud-install").touch()
        config = deployment / ".env"
        config.write_text("ZCLOUD_MODE=panel\n")
        config.chmod(0o600)
        archives = self.state / "backups"
        archives.mkdir(mode=0o700)
        stamp = time.strftime("%Y%m%dT%H%M%SZ", time.gmtime())
        archive = archives / f"zcloud-{stamp}-abcdefgh.tar.age"
        archive.write_bytes(b"age-encryption.org/v1\nsynthetic\n")
        archive.chmod(0o600)
        args = SimpleNamespace(dir=deployment, min_free_mib=1, backup_dir=archives, max_hours=None)
        job = Path(__file__).resolve().parents[1] / "infra/backup_jobs.py"
        with patch.dict(monitor["collect"].__globals__, metrics=lambda *_: {}):
            self.assertTrue(monitor["collect"](args)["backup"])
            # A real job failure before any deployment can be opened.
            result = subprocess.run([sys.executable, "-IB", job, "snapshot"], capture_output=True,
                                    env={"ZCLOUD_BACKUP_DIR": str(archives),
                                         "ZCLOUD_BACKUP_DEPLOYMENT": str(self.state / "missing")})
            self.assertEqual(result.returncode, 1)
            self.assertEqual((archives / "snapshot.incident").read_text(), "deployment")
            self.assertFalse(monitor["collect"](args)["backup"])

    def test_hook_failure_is_retried_without_exposing_output(self):
        self.hook.write_text('#!/bin/sh\necho confidential >&2\nexit 1\n')
        marker = self.state / "backup.incident"
        self.assertEqual(self.report(backup=False), 2)
        self.assertFalse(marker.exists())
        self.hook.write_text('#!/bin/sh\nexit 0\n')
        self.assertEqual(self.report(backup=False), 1)
        self.assertTrue(marker.exists())
        self.hook.write_text('#!/bin/sh\necho confidential\nexit 1\n')
        self.assertEqual(self.report(backup=True), 2)
        self.assertTrue(marker.exists())
        self.hook.write_text('#!/bin/sh\nexit 0\n')
        self.assertEqual(self.report(backup=True), 0)
        self.assertFalse(marker.exists())
        self.assertNotIn("confidential", self.log.getvalue())


if __name__ == "__main__":
    unittest.main()
