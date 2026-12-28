"""End-to-end API, PostgreSQL and Node engine checks inside peak_ci."""
import os
import subprocess
import unittest
from decimal import Decimal
from unittest.mock import patch
from uuid import uuid4

import psycopg

from .test_telegram import ENV, TG, client, launch

BASE = "/api/trading/"
COMMANDS = BASE + "commands"
ACCOUNTS = BASE + "accounts"


def send(c, action, **kwargs):
    body = {"action": action, "request_id": str(uuid4()), **kwargs}
    return c.post(COMMANDS, json=body)


def cycle(price):
    subprocess.run(["node", "backend/engine/test-cycle.cjs", str(price)], timeout=15, check=True)


@patch.dict(os.environ, ENV)
class TradingTest(unittest.TestCase):
    def test_api_worker_and_restart(self):
        with psycopg.connect(os.environ["MIGRATION_DATABASE_URL"], autocommit=True) as db:
            self.assertEqual(db.info.dbname, "peak_ci")
            with client() as c, client() as other:
                self.assertEqual(c.get(ACCOUNTS).status_code, 401)
                self.assertEqual(send(c, "create", plan="base", size=10000).status_code, 401)
                for browser, uid in [(c, 31001), (other, 31002)]:
                    self.assertEqual(browser.post(TG+"mini", json={"initData": launch(uid)}).status_code, 200)
                key = str(uuid4())
                args = dict(plan="base", size=10000, request_id=key)
                self.assertEqual(send(c, "create", **args, balance=999999).status_code, 422)
                self.assertEqual(send(c, "create", **args).status_code, 202)
                self.assertEqual(send(c, "create", **args).status_code, 202)
                changed = dict(args, size=25000)
                self.assertEqual(send(c, "create", **changed).status_code, 409)
                cycle(100)
                done = send(c, "create", **args)
                self.assertEqual(done.status_code, 200)
                account = done.json()["result"]["account_id"]
                self.assertEqual(len(c.get(ACCOUNTS).json()), 1)
                self.assertEqual(other.get(ACCOUNTS).json(), [])
                self.assertEqual(other.get(COMMANDS+"/"+key).status_code, 404)
                self.assertEqual(send(other, "close_all", account_id=account).status_code, 404)
                self.assertEqual(Decimal(c.get("/api/auth/session").json()["profile"]["balance"]), 900)
                # Commands wake even a flat account, but unchanged marks must not create
                # duplicate equity samples within the same minute.
                for _ in range(2):
                    self.assertEqual(send(c, "close_all", account_id=account).status_code, 202)
                    cycle(100)
                samples, minutes = db.execute("""
                    SELECT count(*), count(DISTINCT date_trunc('minute',recorded_at))
                    FROM peak.equity_history WHERE account_id=%s""", (account,)).fetchone()
                self.assertGreater(samples, 0)
                self.assertEqual(samples, minutes)
                order = dict(account_id=account, sym="BTCUSDT", type="market", side=1, margin=500, lev=2,
                             tp=110, request_id=str(uuid4()))
                self.assertEqual(send(c, "order", **order, qty=1000).status_code, 422)
                self.assertEqual(send(c, "order", **order).status_code, 202)
                self.assertEqual(send(c, "order", **order).status_code, 202)
                cycle(100)
                a, = c.get(ACCOUNTS).json()
                self.assertEqual(a["bal"], 9999.45)
                p, = a["positions"]
                self.assertEqual(p["qty"], 10)
                self.assertEqual(send(c, "close", account_id=account, position_id=p["id"], percent=50).status_code, 202)
                cycle(105)
                self.assertEqual(c.get(ACCOUNTS).json()[0]["positions"][0]["qty"], 5)
            # Both HTTP clients are gone. The next worker restores the position and hits TP.
            cycle(111)
            cycle(112)
            self.assertEqual(db.execute("SELECT count(*) FROM peak.positions").fetchone(), (0,))
            trades = db.execute("SELECT exit_price,quantity FROM peak.trades ORDER BY exit_price").fetchall()
            self.assertEqual(trades, [(105, 5), (110, 5)])
            balance, = db.execute("SELECT balance FROM peak.accounts WHERE account_id=%s", (account,)).fetchone()
            self.assertEqual(balance, Decimal("10074.235"))
            for table in ("equity_history", "daily_stats", "balance_history"):
                count, = db.execute(f"SELECT count(*) FROM peak.{table} WHERE account_id=%s", (account,)).fetchone()
                self.assertGreater(count, 0)
