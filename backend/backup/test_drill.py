"""Exercise the same archive, transport, restore and comparison code as the daily job."""
import json
import os
import subprocess
import unittest
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest.mock import patch

import psycopg

from . import archive
from .restore import restore
from ..test_sync import login
from ..test_telegram import ENV, client
from ..test_trading import cycle, send


@patch.dict(os.environ, ENV)
class RestoreDrill(unittest.TestCase):
    def test_restore(self):
        self.assertTrue(os.environ.get("PG_CLUSTER_CONF_ROOT"))
        with psycopg.connect("") as db:
            self.assertEqual((db.info.dbname, db.info.user), ("peak_ci", "peak_backup"))
            self.assertFalse(db.execute("SELECT has_table_privilege('peak.wallets','UPDATE')").fetchone()[0])
        # Include real engine checkpoints with a live position AND a resting order.
        with client() as c:
            login(c, 50001)
            send(c, "create", plan="base", size=10000).raise_for_status()
            cycle(100)
            account, = c.get("/api/trading/accounts").json()
            args = dict(account_id=account["id"], sym="BTCUSDT", side=1, margin=100, lev=2)
            send(c, "order", type="market", **args).raise_for_status()
            send(c, "order", type="limit", price=90, **args).raise_for_status()
            cycle(100)
            settings = dict(revision=0, chart=dict(v=1, frame="15", inds=[], draw={}),
                            name="Recovery drill", pair="BTCUSDT")
            c.put("/api/sync/settings", json=settings).raise_for_status()

        with TemporaryDirectory() as tmp:
            root = Path(tmp)
            state = root / "state"
            state.mkdir()
            key = root / "identity"
            subprocess.run(["age-keygen", "-o", str(key)], check=True)
            public = subprocess.check_output(["age-keygen", "-y", str(key)], text=True).strip()
            config = root / "rclone.conf"
            config.write_text("[vault]\ntype = local\n")
            remote = root / "offsite"
            revision = subprocess.check_output(["git", "rev-parse", "HEAD"], text=True).strip()
            # A committed change after fingerprinting must not appear in the dump.
            original = archive.fingerprint

            def concurrent_write(db):
                before = original(db)
                with client() as c:
                    login(c, 50002)
                return before

            with patch.dict(os.environ, RCLONE_CONFIG=str(config)), \
                    patch.object(archive, "fingerprint", concurrent_write):
                receipt = archive.backup(state, "vault:" + str(remote), public, revision)
            self.assertEqual(receipt, json.loads((state / "last-success.json").read_text()))
            blob = remote / receipt["object"]
            self.assertTrue(blob.read_bytes().startswith(b"age-encryption.org/v1"))
            self.assertNotIn(b"Recovery drill", blob.read_bytes())
            with psycopg.connect("") as db:
                after = original(db)
            result = restore(blob, receipt["sha256"], key, root / "cluster")
            self.assertEqual(result["release"], revision)
            config_text = (root / "cluster" / "postgresql.conf").read_text()
            self.assertTrue(config_text.endswith("listen_addresses = ''\nunix_socket_directories = ''\n"))
            counts = result["tables"]
            self.assertEqual(counts["peak.users"] + 1, after["peak.users"]["rows"])
            for name in ("users", "wallets", "transactions", "accounts", "positions", "orders", "trades",
                         "user_settings", "trade_commands", "equity_history", "balance_history"):
                self.assertGreater(counts["peak." + name], 0, name)
            with psycopg.connect("") as db:
                self.assertEqual(original(db), after, "Restore must not modify the source")
            print("RESTORE_DRILL", json.dumps(result), flush=True)
            if summary := os.environ.get("GITHUB_STEP_SUMMARY"):
                with open(summary, "a", encoding="utf-8") as file:
                    file.write(f"### PostgreSQL recovery drill\n\n"
                               f"Verified {len(counts)} tables and {sum(counts.values())} rows "
                               f"in **{result['seconds']} s**. Encrypted archive {receipt['bytes']} bytes. "
                               "Source unchanged. Local transport fixture, no production data.\n")
