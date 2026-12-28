"""Post-backup pilot, pause/resume, burst and failure tests in the disposable cluster."""
import os
import time
import unittest
from concurrent.futures import ThreadPoolExecutor
from contextlib import ExitStack
from unittest.mock import patch
from uuid import uuid4

import psycopg

from . import ops
from .test_sync import login, stream
from .test_telegram import ENV, TG, client, launch
from .test_trading import ACCOUNTS, COMMANDS, cycle, send


@patch.dict(os.environ, ENV)
class RolloutTest(unittest.TestCase):
    def setUp(self):
        self.assertTrue(os.environ.get("PG_CLUSTER_CONF_ROOT"))
        self.db = psycopg.connect(os.environ["MIGRATION_DATABASE_URL"], autocommit=True)
        self.addCleanup(self.db.close)
        self.assertEqual(self.db.info.dbname, "peak_ci")
        self.addCleanup(self.mode, "paused")
        self.mode("paused")
        cycle(100)

    def mode(self, name, pilots=()):
        self.db.execute("UPDATE peak.rollout SET mode=%s,pilot_ids=%s", (name, list(pilots)))

    def test_pilot_pause_and_rollback(self):
        with client() as pilot, client() as other:
            self.mode("pilot", [62001])
            login(pilot, 62001)
            self.assertEqual(other.post(TG+"mini", json={"initData": launch(62002)}).status_code, 423)
            self.mode("open")
            login(other, 62002)
            key = str(uuid4())
            args = dict(plan="base", size=10000, request_id=key)
            self.assertEqual(send(pilot, "create", **args).status_code, 202)
            # Pause before execution, drain the accepted command, keep the same committed ledger.
            self.mode("paused")
            self.assertEqual(send(pilot, "demo").status_code, 423)
            self.assertEqual(send(other, "demo").status_code, 423)
            cycle(100)
            result = pilot.get(COMMANDS+"/"+key).json()["result"]
            self.assertTrue(result["ok"])
            self.assertEqual(send(pilot, "create", **args).json()["result"], result)
            self.assertEqual(other.get(COMMANDS+"/"+key).status_code, 404)
            self.assertEqual(other.get(ACCOUNTS).json(), [])
            self.assertEqual(self.db.execute("SELECT count(*) FROM peak.trade_commands WHERE result IS NULL").fetchone(), (0,))
            self.mode("pilot", [62001])
            self.assertEqual(send(other, "demo").status_code, 423)
            self.assertEqual(send(pilot, "create", **args).json()["result"], result)
            cycle(100)
            self.assertEqual(len(pilot.get(ACCOUNTS).json()), 1)
            self.assertEqual(self.db.execute("SELECT amount,balance_after FROM peak.transactions WHERE operation_id=%s",
                                             (key,)).fetchall(), [(-100, 900)])
            # Verify the HTTPS pilot's post-backup operation also survived the pause and engine restarts.
            self.assertEqual(self.db.execute("""SELECT count(*) FROM peak.trades JOIN peak.users USING(user_id)
                                               WHERE telegram_id=61001""").fetchone(), (1,))

    def test_parallel_clients(self):
        self.mode("open")
        with ExitStack() as stack:
            sessions = []
            for n in range(8):
                c = stack.enter_context(client())
                login(c, 63000+n)
                ws = stack.enter_context(stream(c))
                self.assertEqual(ws.receive_json()["telegramId"], str(63000+n))
                sessions.append((c, ws, str(uuid4())))
            cycle(100)

            def submit(job):
                c, _, key = job
                start = time.monotonic()
                response = send(c, "create", plan="base", size=10000, request_id=key)
                self.assertEqual(response.status_code, 202, response.text)
                return time.monotonic()-start

            start = time.monotonic()
            with ThreadPoolExecutor(max_workers=8) as pool:
                timings = sorted(pool.map(submit, sessions*4))
            cycle(100)
            for i, (c, ws, key) in enumerate(sessions):
                data = ws.receive_json()
                self.assertEqual(data["telegramId"], str(63000+i))
                self.assertEqual(data["wallet"], 900)
                account, = data["accounts"]
                self.assertEqual(c.get(COMMANDS+"/"+key).json()["result"]["account_id"], account["id"])
                self.assertEqual(self.db.execute("SELECT count(*) FROM peak.transactions WHERE operation_id=%s",
                                                 (key,)).fetchone(), (1,))
            total = time.monotonic()-start
            p95 = timings[30]
            report = f"8 clients, 8 WebSockets, 32 submissions, 8 unique debits, HTTP p95 {p95:.3f}s, total {total:.3f}s"
            print("CUTOVER_LOAD", report, flush=True)
            self.assertLess(p95, 2)
            self.assertLess(total, 10)
            if note := os.environ.get("GITHUB_STEP_SUMMARY"):
                with open(note, "a", encoding="utf-8") as file:
                    file.write("\n### Pilot load test\n\n"+report+"\n")

    def test_unavailable_prices_engine_and_database(self):
        self.mode("open")
        with client() as c:
            login(c, 64001)
            self.assertEqual(c.get("/internal/runtime").status_code, 200)
            for column, flag in [("quote_at", "quotes"), ("completed_at", "engine")]:
                self.db.execute(f"UPDATE peak.engine_status SET {column}=now()-interval '30 seconds'")
                health = c.get("/internal/runtime")
                self.assertEqual(health.status_code, 503)
                self.assertFalse(health.json()[flag])
                self.assertEqual(send(c, "demo").status_code, 503)
                cycle(100)
            with patch.dict(os.environ, DATABASE_URL="host=/missing/peak-socket dbname=peak_ci"):
                self.assertEqual(c.get("/api/ready").status_code, 503)
                self.assertEqual(c.get(ACCOUNTS).json(), {"detail": "database unavailable"})
                self.assertEqual(send(c, "demo").status_code, 503)
            self.assertEqual(c.get("/api/ready").status_code, 200)
            self.assertFalse(c.get("/internal/runtime").json()["api"])
            cycle(100)
            self.assertEqual(c.get(ACCOUNTS).json(), [])
            self.assertEqual(send(c, "demo").status_code, 202)
            cycle(100)
            self.assertEqual(len(c.get(ACCOUNTS).json()), 1)


class WatchTest(unittest.TestCase):
    @patch.dict(os.environ, PEAK_RUNTIME_HEARTBEAT="https://monitor.invalid/id")
    @patch.object(ops, "ping")
    @patch.object(ops, "check")
    def test_runtime_alarm(self, check, ping):
        ops.main()
        ping.assert_called_once_with("https://monitor.invalid/id")
        check.side_effect = OSError("no API socket")
        with self.assertRaises(SystemExit) as failed:
            ops.main()
        self.assertEqual(failed.exception.code, 1)
        ping.assert_called_with("https://monitor.invalid/id", "/fail")
