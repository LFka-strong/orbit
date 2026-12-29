"""Owner-only finance and settlement on the disposable peak_ci database."""
import os
import unittest
from concurrent.futures import ThreadPoolExecutor
from decimal import Decimal
from threading import Barrier
from unittest.mock import patch
from uuid import uuid4

import psycopg

from .auth import SESSION, digest
from .db import connect
from .test_operations import command, post
from .test_sync import login, stream
from .test_telegram import ENV, client
from .test_trading import cycle, send

URL = "/api/trading/admin/finance"
TARGET = 81601
OWNER = 61003


def decide(browser, path, action, actor=OWNER, **kwargs):
    return browser.post(path, headers={"X-Peak-Profile": str(actor)}, json=dict(action=action, expected="approved" if action=="credit" else "pending", **kwargs))


class FinanceTest(unittest.TestCase):
    def setUp(self):
        self.assertTrue(os.environ.get("PG_CLUSTER_CONF_ROOT"))
        self.db = self.enterContext(psycopg.connect(os.environ["MIGRATION_DATABASE_URL"], autocommit=True))
        self.assertEqual(self.db.info.dbname, "peak_ci")
        self.addCleanup(self.db.execute, "UPDATE peak.rollout SET mode='paused'")
        self.db.execute("UPDATE peak.rollout SET mode='open'")
        self.enterContext(patch.dict(os.environ, ENV))
        self.owner, self.second, self.user, self.admin, self.support = [self.enterContext(client()) for _ in range(5)]
        for c, uid in [(self.owner, OWNER), (self.second, OWNER), (self.user, TARGET),
                       (self.admin, 81602), (self.support, 81603)]:
            login(c, uid)
        self.db.execute("""INSERT INTO peak.admin_users(user_id,role)
            SELECT user_id,CASE WHEN telegram_id=81602 THEN 'admin' ELSE 'support' END
            FROM peak.users WHERE telegram_id IN (81602,81603)""")
        cycle(100)
        self.assertEqual(send(self.user, "create", plan="base", size=10000).status_code, 202)
        self.assertEqual(send(self.user, "demo").status_code, 202)
        cycle(100)
        self.uid, self.account = self.db.execute("""SELECT user_id,account_id FROM peak.users JOIN peak.accounts
            USING(user_id) WHERE telegram_id=%s AND progress->>'demo' IS DISTINCT FROM 'true'""", (TARGET,)).fetchone()
        post(self.owner, TARGET, command("gift", plan="fast", size=5000)).raise_for_status()
        self.db.execute("""UPDATE peak.accounts SET stage=2,balance=10200,
            progress=progress||'{"stage":2,"days":5,"bal":10200,"equity":10200}'::jsonb
            WHERE account_id=%s""", (self.account,))

    def report(self, **filters):
        r = self.owner.get(URL, params=dict(target=TARGET, **filters))
        r.raise_for_status()
        self.assertEqual(r.headers["cache-control"], "no-store")
        return r.json()

    def request(self):
        key = str(uuid4())
        for _ in range(2):
            self.assertEqual(send(self.user, "payout", account_id=str(self.account), request_id=key).status_code, 202)
        cycle(100)
        report = self.report(state="pending")
        self.assertEqual(report["total"], 1)
        return URL + "/payouts/" + report["items"][0]["id"]

    def balances(self):
        return self.db.execute("""SELECT w.balance,a.balance FROM peak.wallets w JOIN peak.accounts a
            USING(user_id) WHERE a.account_id=%s""", (self.account,)).fetchone()

    def race(self, path, action):
        gate = Barrier(2, timeout=5)

        def compete(browser):
            gate.wait()
            return decide(browser, path, action).status_code

        with ThreadPoolExecutor(max_workers=2) as pool:
            self.assertEqual(sorted(pool.map(compete, [self.owner, self.second])), [200, 409])

    def test_owner_settlement_and_reconciliation(self):
        purchases = self.report(section="purchase")
        self.assertEqual(purchases["total"], 1)
        sale, = purchases["items"]
        self.assertEqual((sale["plan"], sale["accountId"], Decimal(sale["amount"])), ("base", str(self.account), 100))
        self.assertEqual(self.report(source="confirmed")["summary"], [])
        self.assertEqual(self.owner.get(URL+"?start=2024-01-01&end=2023-12-31").status_code, 422)
        self.assertEqual(self.report(start="2024-01-01", end="2024-01-01")["total"], 0)
        path = self.request()
        self.assertEqual(self.balances(), (900, 10200))
        self.assertEqual(send(self.user, "payout", account_id=str(self.account)).status_code, 202)
        cycle(100)
        self.assertEqual(self.report()["total"], 1)
        card = self.owner.get(path).json()
        self.assertEqual(card["purchase"]["id"], sale["id"])
        self.assertEqual((Decimal(card["profit"]), card["share"], Decimal(card["amount"])), (200, 80, 160))
        self.assertEqual(Decimal(self.report()["summary"][0]["pending"]), 160)
        with client() as anon:
            self.assertEqual(anon.get(URL).status_code, 401)
        for browser, tg in [(self.admin, 81602), (self.support, 81603), (self.user, TARGET)]:
            self.assertEqual(browser.get(URL).status_code, 403)
            self.assertEqual(browser.get(path).status_code, 403)
            self.assertEqual(decide(browser, path, "approve", tg).status_code, 403)
        with connect() as db:
            self.assertIsNone(db.execute("SELECT peak.payout_card(%s,%s)",
                                         (digest(self.admin.cookies[SESSION]), card["id"])).fetchone()[0])
        with self.assertRaises(psycopg.errors.InsufficientPrivilege), connect() as db:
            db.execute("UPDATE peak.payout_requests SET state='paid'")
        self.assertEqual(decide(self.owner, path, "approve", TARGET).status_code, 403)
        self.assertEqual(decide(self.owner, path, "credit").status_code, 409)
        self.assertEqual(decide(self.owner, path, "approve", amount=999).status_code, 422)
        self.assertEqual(decide(self.owner, path, "reject", reason="  ").status_code, 422)
        self.assertEqual(decide(self.owner, path, "reject", reason="Проверка условий").status_code, 200)
        rejected = self.owner.get(path).json()
        self.assertEqual(rejected["state"], "rejected")
        self.assertEqual(rejected["decisions"][0]["reason"], "Проверка условий")
        self.assertEqual(decide(self.owner, path, "approve").status_code, 409)
        self.assertEqual(self.balances(), (900, 10200))

        path = self.request()
        self.race(path, "approve")
        self.assertEqual(decide(self.owner, path, "reject", reason="Устаревшая вкладка").status_code, 409)
        cycle(100)
        self.assertEqual(self.balances(), (900, 10200))
        self.assertEqual(Decimal(self.report()["summary"][0]["approved"]), 160)
        self.race(path, "credit")
        self.assertEqual(self.owner.get(path).json()["state"], "queued")
        cycle(100)
        cycle(100)
        self.assertEqual(decide(self.owner, path, "credit").status_code, 409)
        self.assertEqual(self.balances(), (1060, 10000))
        paid = self.owner.get(path).json()
        self.assertTrue(paid["reconciled"])
        self.assertEqual(paid["state"], "paid")
        self.assertEqual([d["action"] for d in paid["decisions"]], ["approve", "credit"])
        self.assertTrue(all(d["actor"] == str(OWNER) and d["at"] for d in paid["decisions"]))
        self.assertEqual(self.db.execute("""SELECT count(*),sum(amount) FROM peak.transactions
            WHERE user_id=%s AND kind='payout'""", (self.uid,)).fetchone(), (1, 160))
        with stream(self.user) as ws:
            self.assertEqual(sorted(p["state"] for p in ws.receive_json()["payouts"]), ["paid", "rejected"])
        self.assertEqual(self.owner.get("/api/trading/admin/audit?action=payout_credit&target=81601")
                         .json()["items"][0]["outcome"], "conflict")
        totals, = self.report(state="paid")["summary"]
        self.assertEqual((totals["requests"], Decimal(totals["paid"]), Decimal(totals["sales"])), (2, 160, 100))
        self.assertEqual(sum(Decimal(d["paid"]) for d in totals["days"]), 160)
        # Only reconciled external fixtures appear in cash totals. A free grant is never a sale.
        self.db.execute("""INSERT INTO peak.confirmed_operations(receipt,user_id,account_id,kind,amount,currency,confirmed_at)
            SELECT account_id::text||c,user_id,account_id,'purchase',12,c,now() FROM peak.accounts
            CROSS JOIN (VALUES('EUR'),('USD')) currencies(c) WHERE user_id=%s""", (self.uid,))
        cash = self.report(source="confirmed", section="purchase")
        self.assertEqual(cash["total"], 2)
        self.assertEqual([(t["currency"], Decimal(t["sales"])) for t in cash["summary"]], [("EUR", 12), ("USD", 12)])
        self.assertEqual(Decimal(self.report()["summary"][0]["sales"]), 100)
