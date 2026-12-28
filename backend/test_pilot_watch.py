"""Private pilot monitoring tests without real credentials or network calls."""
import os
import unittest
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest.mock import Mock, patch

import httpx

from . import pilot_watch as watch


class PilotWatchTests(unittest.TestCase):
    def test_degraded_runtime_retains_cause(self):
        def respond(request):
            if request.url.path == "/api/ready":
                return httpx.Response(200, json={"status": "ready"})
            return httpx.Response(503, json={"status": "degraded", "api": True, "engine": True,
                                            "quotes": False, "queue": True, "transactions": False})

        with httpx.Client(transport=httpx.MockTransport(respond), base_url="http://localhost") as client:
            self.assertEqual(watch.runtime(client), {"quotes", "transactions"})

    def test_backup_failure_age_and_recovery(self):
        with TemporaryDirectory() as work:
            folder = Path(work)
            now = 200000
            self.assertFalse(watch.backup_ok(folder, now))
            for name, age, ok in [("success", 26*3600, False), ("success", 3600, True),
                                  ("exit-code", 60, False), ("success", 1, True)]:
                (folder/name).touch()
                os.utime(folder/name, (now-age, now-age))
                self.assertEqual(watch.backup_ok(folder, now), ok)

    def test_alert_deduplication_retry_recovery_and_test_isolation(self):
        with TemporaryDirectory() as work:
            folder = Path(work)
            send = Mock()
            watch.report(folder, set(), send)
            send.assert_not_called()
            watch.report(folder, {"quotes"}, send)
            watch.report(folder, {"quotes"}, send)
            self.assertEqual(send.call_count, 1)
            watch.report(folder, {"test"}, send, test=True)
            watch.report(folder, {"test"}, send, test=True)
            self.assertEqual(send.call_count, 2)
            send.side_effect = TimeoutError
            with self.assertRaises(TimeoutError):
                watch.report(folder, set(), send)
            send.side_effect = None
            watch.report(folder, set(), send)
            self.assertIn("Восстановлено", send.call_args.args[0])
            self.assertEqual(send.call_count, 4)

    def test_reject_nonprivate_chat_before_post(self):
        with TemporaryDirectory() as work, patch.dict(os.environ, CREDENTIALS_DIRECTORY=work):
            (Path(work)/"telegram").write_text('{"owner":-12,"token":"fixture"}')
            with patch.object(watch.httpx, "Client") as client, self.assertRaises(ValueError):
                watch.send("test")
            client.assert_not_called()

    def test_failed_checks_are_attributed(self):
        with patch.object(watch.httpx, "Client", side_effect=httpx.ConnectError("offline")), \
                patch.object(watch, "backup_ok", side_effect=FileNotFoundError), \
                patch.object(watch.subprocess, "run", return_value=Mock(returncode=3)), \
                patch.object(watch.shutil, "disk_usage", return_value=Mock(free=0)):
            self.assertEqual(watch.probe(), {"ready", "site", "backup", "timer", "disk"})
