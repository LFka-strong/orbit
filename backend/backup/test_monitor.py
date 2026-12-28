"""Failure paths are unit tested without a network connection or any real credentials."""
import os
import unittest
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest.mock import patch

from . import archive
from .restore import restore


@patch.dict(os.environ, {"PEAK_HEARTBEAT": "https://monitor.invalid/id", "STATE_DIRECTORY": ".",
                         "PEAK_REMOTE": "offsite:test", "PEAK_RECIPIENT": "test", "PEAK_REVISION": "0"*40})
class BackupTest(unittest.TestCase):
    @patch.object(archive.httpx, "post")
    @patch.object(archive, "backup")
    def test_completion_and_failure(self, backup, post):
        with patch.object(archive.os, "umask"):
            archive.daily()
            post.assert_called_once_with("https://monitor.invalid/id", timeout=10, follow_redirects=False)
            post.reset_mock()
            backup.side_effect = OSError("storage unavailable")
            with self.assertRaises(SystemExit) as failed:
                archive.daily()
            self.assertEqual(failed.exception.code, 1)
            post.assert_called_once_with("https://monitor.invalid/id/fail", timeout=10, follow_redirects=False)

    @patch.object(archive.httpx, "post", side_effect=TimeoutError)
    @patch.object(archive, "backup")
    def test_monitor_down_fails_job(self, backup, post):
        with patch.object(archive.os, "umask"), self.assertRaises(SystemExit):
            archive.daily()
        self.assertEqual(post.call_count, 2)

    def test_failed_readback_preserves_last_good_receipt(self):
        def encrypt(path, *args):
            path.write_bytes(b"fixture")
            return {"snapshot_at": archive.utc()}

        with TemporaryDirectory() as folder, patch.object(archive, "encrypt", encrypt), \
                patch.object(archive, "upload", side_effect=RuntimeError("readback mismatch")):
            state = Path(folder)
            receipt = state / "last-success.json"
            receipt.write_bytes(b"previous")
            with self.assertRaises(RuntimeError):
                archive.backup(state, "offsite:test", "recipient", "a"*40)
            self.assertEqual(receipt.read_bytes(), b"previous")
            self.assertEqual(list(state.iterdir()), [receipt])

    def test_integrity_and_existing_data_directory_guards(self):
        with TemporaryDirectory() as folder:
            root = Path(folder)
            file = root / "test.age"
            file.write_bytes(b"damaged")
            with self.assertRaisesRegex(ValueError, "trusted receipt"):
                restore(file, "0"*64, root / "key", root / "db")
            self.assertFalse((root / "db").exists())
            with file.open("rb") as stream:
                digest = archive.checksum(stream)
            with self.assertRaises(FileExistsError):
                restore(file, digest, root / "key", root)
