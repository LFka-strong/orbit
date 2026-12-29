"""Private fixtures only. No live services are stopped during the outage checks."""
import json
import os
import time
import unittest
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest.mock import patch

import psycopg

from . import telemetry
from .auth import SESSION, digest
from .db import connect
from .test_sync import login
from .test_telegram import ENV, client
from .test_trading import cycle


class SamplerTest(unittest.TestCase):
    def setUp(self):
        root = Path(self.enterContext(TemporaryDirectory()))
        self.groups = root / "groups"
        self.signals = root / "signals"
        self.enterContext(patch.object(telemetry, "CGROUPS", self.groups))
        self.enterContext(patch.object(telemetry, "SIGNALS", self.signals))
        self.cache = telemetry.Sampler()

    def test_scoped_resources_cache_and_restart(self):
        pilot = self.groups / telemetry.PILOT
        api = pilot / "peak-api.service"
        api.mkdir(parents=True)
        other = self.groups / "system.slice" / "unrelated.service"
        other.mkdir(parents=True)
        (other / "cpu.stat").write_text("usage_usec 778899")
        (pilot / "memory.max").write_text("max")
        (api / "cpu.stat").write_text("usage_usec 1000\nuser_usec 800\n")
        (api / "cpu.max").write_text("25000 100000")
        (api / "memory.current").write_text("10485760")
        (api / "memory.max").write_text("67108864")
        with patch.object(telemetry.time, "monotonic", side_effect=[10, 11, 14, 15, 20, 21, 30, 31, 220, 221]):
            a = self.cache.sample(watchdog=True)
            self.assertEqual([x["service"] for x in a["resources"]], ["pilot", "api"])
            self.assertEqual(a["resources"][0]["memoryLimit"], 0)
            self.assertIsNone(a["resources"][1]["cpu"])
            self.assertIsNotNone(a["watchAt"])
            self.assertIsNone(a["backup"])
            (api / "cpu.stat").write_text("usage_usec 1251000")
            with patch.object(telemetry, "groups", side_effect=AssertionError("cache missed")):
                self.assertEqual(a, self.cache.sample())
            b = self.cache.sample()
            self.assertEqual(b["resources"][1], dict(service="api", cpu=12.5, cpuLimit=25,
                                                      memory=10485760, memoryLimit=67108864))
            (api / "cpu.stat").write_text("usage_usec 5")
            (api / "memory.max").write_text("never expose this")
            c = self.cache.sample()
            self.assertIsNone(c["resources"][1]["cpu"])
            self.assertIsNone(c["resources"][1]["memoryLimit"])
            self.assertNotIn("never expose", json.dumps(c))
            self.assertIsNone(self.cache.sample()["interval"])

    def test_age_failure_and_recovery(self):
        self.signals.mkdir()
        now = time.time()
        success = self.signals / "success"
        error = self.signals / "private-error-detail"
        for marker, age, result, overdue in [(success, 27*3600, "ok", True), (success, 90, "ok", False),
                                              (error, 60, "failed", False), (success, 1, "ok", False)]:
            marker.write_text("hidden content")
            os.utime(marker, (now-age, now-age))
            backup = telemetry.Sampler().sample()["backup"]
            self.assertEqual(backup["result"], result)
            self.assertIs(backup["overdue"], overdue)
            self.assertNotIn("private", json.dumps(backup))
            self.assertNotIn("hidden", json.dumps(backup))
            self.assertLessEqual(backup["successAt"], backup["attemptAt"])


@patch.dict(os.environ, ENV)
class SystemStatusTest(unittest.TestCase):
    def test_status_outages_and_permissions(self):
        self.assertTrue(os.environ.get("PG_CLUSTER_CONF_ROOT"))
        url = "/api/trading/admin/system"
        with psycopg.connect(os.environ["MIGRATION_DATABASE_URL"], autocommit=True) as db, \
                client() as admin, client() as support, client() as owner, TemporaryDirectory() as work:
            self.assertEqual(db.info.dbname, "peak_ci")
            db.execute("UPDATE peak.rollout SET mode='open'")
            self.assertEqual(admin.get(url).status_code, 401)
            login(admin, 81401)
            self.assertEqual(admin.get(url).status_code, 403)
            login(support, 81402)
            login(owner, 61003)
            db.execute("""INSERT INTO peak.admin_users(user_id,role)
                          SELECT user_id,CASE WHEN telegram_id=81401 THEN 'admin' ELSE 'support' END
                          FROM peak.users WHERE telegram_id IN (81401,81402)""")
            self.assertEqual(support.get(url).status_code, 403)
            with connect() as api:
                self.assertIsNone(api.execute("SELECT peak.system_status(%s)",
                                             (digest(support.cookies[SESSION]),)).fetchone()[0])
            self.assertEqual(owner.get(url).status_code, 200)
            self.assertEqual(owner.post(url).status_code, 405)
            cycle(100)
            response = admin.get(url)
            self.assertEqual(response.headers["cache-control"], "no-store")
            normal = response.json()
            self.assertTrue(normal["engineOk"] and normal["quotesOk"] and normal["queueOk"])
            self.assertIsNotNone(normal["quoteAt"])
            self.assertNotIn(admin.cookies[SESSION], response.text)
            self.assertEqual(set(normal), {"engineAt", "engineOk", "executionOk", "quoteAt", "oldestQuoteAt",
                                           "quotesOk", "feedErrorAt", "queueOk", "oldestPendingAt", "checkedAt",
                                           "apiOk", "watchAt", "sampledAt", "resources", "interval", "backup"})
            db.execute("UPDATE peak.engine_status SET quote_at=now()-interval '30 seconds'")
            stale = admin.get(url).json()
            self.assertFalse(stale["quotesOk"])
            self.assertIsNone(stale["feedErrorAt"])
            self.assertGreater(stale["quoteAt"], stale["oldestQuoteAt"])
            db.execute("UPDATE peak.engine_status SET feed_error_at=clock_timestamp()")
            self.assertIsNotNone(admin.get(url).json()["feedErrorAt"])
            db.execute("UPDATE peak.engine_status SET completed_at=now()-interval '20 seconds'")
            self.assertFalse(admin.get(url).json()["engineOk"])
            db.execute("""INSERT INTO peak.trade_commands(user_id,request_id,payload,submitted_at)
                          SELECT user_id,gen_random_uuid(),'{"action":"demo"}',now()-interval '20 seconds'
                          FROM peak.users WHERE telegram_id=81401""")
            queued = admin.get(url).json()
            self.assertFalse(queued["queueOk"])
            self.assertGreaterEqual(queued["checkedAt"] - queued["oldestPendingAt"], 20000)
            cycle(100)
            recovered = admin.get(url).json()
            self.assertTrue(recovered["quotesOk"] and recovered["engineOk"] and recovered["queueOk"])
            self.assertIsNone(recovered["feedErrorAt"])
            self.assertIsNone(recovered["oldestPendingAt"])
            with patch.dict(os.environ, DATABASE_URL="host=/missing/peak-status dbname=peak_ci"):
                down = admin.get(url)
                self.assertEqual(down.status_code, 503)
                self.assertEqual(down.json(), {"detail": "database unavailable"})
            self.assertEqual(admin.get(url).status_code, 200)
            success = Path(work) / "success"
            success.touch()
            old = time.time() - 27*3600
            os.utime(success, (old, old))
            with patch.object(telemetry, "SIGNALS", Path(work)):
                for overdue in (True, False):
                    with patch("backend.admin.sampler", telemetry.Sampler()):
                        self.assertIs(admin.get(url).json()["backup"]["overdue"], overdue)
                    success.touch()
            db.execute("DELETE FROM peak.admin_users WHERE user_id=(SELECT user_id FROM peak.users WHERE telegram_id=81401)")
            self.assertEqual(admin.get(url).status_code, 403)
            db.execute("UPDATE peak.rollout SET mode='paused'")
