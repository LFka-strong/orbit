"""Synthetic journal and role checks in the disposable cluster only."""
import os
import unittest
from collections import Counter
from datetime import datetime, timedelta, timezone
from decimal import Decimal
from unittest.mock import patch

import psycopg

from .app import scan_reviews
from .auth import SESSION, digest
from .db import connect
from .test_sync import login
from .test_telegram import ENV, client

URL = "/api/trading/admin/reviews"
START = datetime(2024, 1, 1, tzinfo=timezone.utc)


class ReviewTest(unittest.TestCase):
    def setUp(self):
        self.assertTrue(os.environ.get("PG_CLUSTER_CONF_ROOT"))
        self.db = self.enterContext(psycopg.connect(os.environ["MIGRATION_DATABASE_URL"], autocommit=True))
        self.assertEqual(self.db.info.dbname, "peak_ci")
        self.addCleanup(self.db.execute, "UPDATE peak.rollout SET mode='paused'")
        self.db.execute("UPDATE peak.rollout SET mode='open'")
        self.enterContext(patch.dict(os.environ, ENV))
        self.owner, self.reader, self.support, self.user = [self.enterContext(client()) for _ in range(4)]
        for c, tg in [(self.owner, 61003), (self.reader, 81501), (self.support, 81502), (self.user, 81503)]:
            login(c, tg)
        self.db.execute("""INSERT INTO peak.admin_users(user_id,role)
            SELECT user_id,CASE WHEN telegram_id=81501 THEN 'admin' ELSE 'support' END
            FROM peak.users WHERE telegram_id IN (81501,81502)""")
        self.accounts = [self.db.execute("""INSERT INTO peak.accounts(user_id,plan,size,balance,status)
            SELECT user_id,'base',5000,5000,'closed' FROM peak.users WHERE telegram_id=%s
            RETURNING user_id,account_id""", (tg,)).fetchone() for tg in (81501, 81503, 81501)]

    def fill(self, index, at, duration=60, side=1, qty=10, entry=100, price=102):
        opened = START + timedelta(seconds=at)
        self.db.execute("""INSERT INTO peak.trades(user_id,account_id,symbol,side,quantity,entry_price,
            exit_price,fees,funding,net,opened_at,closed_at)
            VALUES(%s,%s,'BTCUSDT',%s,%s,%s,%s,0,0,1,%s,%s)""",
                        (*self.accounts[index], side, qty, entry, price, opened, opened+timedelta(seconds=duration)))

    def signals(self):
        for _ in range(30):
            scan_reviews()
            data = self.reader.get(URL).json()
            if not data["pending"]:
                return [s for s in data["items"] if s["first"] in ("81501", "81503")]
        self.fail("queue did not drain")

    def test_analysis_journal_replay_and_decisions(self):
        self.fill(0, 0, 5, qty=4, price=99)
        uid, account = self.accounts[0]
        self.db.execute("""INSERT INTO peak.positions(user_id,account_id,symbol,side,quantity,entry_price,margin,opened_at)
            VALUES(%s,%s,'BTCUSDT',1,6,100,10,%s)""", (uid, account, START))
        self.assertEqual(self.signals(), [])
        self.db.execute("DELETE FROM peak.positions WHERE account_id=%s", (account,))
        self.fill(0, 0, qty=6, price=104)
        self.fill(1, 5, qty=9, entry=100.05)
        self.fill(0, 300)
        self.fill(1, 300)
        self.assertEqual([s["kind"] for s in self.signals()], ["match", "match"])
        self.fill(0, 600)
        self.fill(1, 601)
        self.fill(0, 900)
        self.fill(2, 902, side=-1)
        self.fill(0, 1200, 10)
        # Same popular instrument but different timing, price, volume or same profile.
        for n, change in enumerate([dict(duration=66), dict(qty=8), dict(price=103), dict(entry=101), {}]):
            self.fill(0, 1500+300*n)
            self.fill(1 if change else 2, 1500+300*n, **change)
        self.fill(0, 3600)
        self.fill(1, 3606)
        self.fill(0, 90000)
        self.fill(1, 90001)
        items = self.signals()
        self.assertEqual(Counter(s["kind"] for s in items), dict(short=1, opposite=1, copy=1, match=3))
        item = next(s["id"] for s in items if s["kind"] == "copy")
        url = URL + "/" + item
        card = self.reader.get(url).json()
        self.assertEqual(len(card["positions"]), 6)
        group, = [p for p in card["positions"] if p["fills"] == 2]
        self.assertEqual((Decimal(group["quantity"]), Decimal(group["exit"]), Decimal(group["net"])), (10, 102, 2))
        journal = "/api/trading/admin/users/81501/trades?source=" + group["source"]
        rows = self.reader.get(journal).json()
        self.assertEqual(rows["total"], 2)
        self.assertEqual([Decimal(t["quantity"]) for t in rows["items"]], [6, 4])
        self.assertEqual(self.reader.get(journal.replace("81501", "81503")).json()["items"], [])
        self.assertEqual(self.reader.get(journal+"&state=open").status_code, 422)
        self.assertEqual(self.reader.get(URL+"?kind=copy&state=new").json()["items"][0]["id"], item)
        edit = dict(revision=0, state="checking", comment="Сравнить исполнения")
        actor = {"X-Peak-Profile": "61003"}
        for browser in (self.support, self.user):
            for path in (URL, url, journal):
                self.assertEqual(browser.get(path).status_code, 403)
        for browser, tg in [(self.support, 81502), (self.user, 81503), (self.reader, 81501)]:
            self.assertEqual(browser.post(url, json=edit, headers={"X-Peak-Profile": str(tg)}).status_code, 403)
        self.assertEqual(self.owner.post(url, json=edit, headers={"X-Peak-Profile": "81501"}).status_code, 403)
        self.assertEqual(self.owner.post(url, json=edit, headers=dict(actor, Origin="https://other.test")).status_code, 403)
        self.assertEqual(self.owner.post(url, json=dict(edit, comment=" "), headers=actor).status_code, 422)
        self.assertEqual(self.owner.post(url, json=edit, headers=actor).status_code, 200)
        self.assertEqual(self.owner.post(url, json=edit, headers=actor).status_code, 409)
        last = dict(revision=1, state="confirmed", comment="Синхронность подтверждена")
        self.assertEqual(self.owner.post(url, json=last, headers=actor).status_code, 200)
        self.db.execute("""INSERT INTO peak.review_pending(user_id,account_id,trade_id)
            SELECT user_id,account_id,id FROM peak.trades WHERE user_id=%s""", (uid,))
        self.assertEqual(len(self.signals()), len(items))
        final = self.reader.get(url).json()
        self.assertEqual(final["state"], "confirmed")
        self.assertEqual([e["comment"] for e in final["history"]], [last["comment"], edit["comment"]])
        self.assertTrue(all(e["actor"] == "61003" and e["at"] for e in final["history"]))
        audit = self.owner.get("/api/trading/admin/audit?action=review&target=81503").json()
        self.assertEqual(audit["items"][0]["after"], "confirmed")
        self.assertNotIn(last["comment"], str(audit))
        self.assertFalse(self.db.execute("SELECT blocked FROM peak.users WHERE user_id=%s", (uid,)).fetchone()[0])
        with connect() as db:
            self.assertIsNone(db.execute("SELECT peak.review_card(%s,%s)",
                                         (digest(self.support.cookies[SESSION]), int(item))).fetchone()[0])
        with self.assertRaises(psycopg.errors.InsufficientPrivilege), connect() as db:
            db.execute("DELETE FROM peak.review_history")
        self.db.execute("DELETE FROM peak.admin_users WHERE user_id=%s", (uid,))
        self.assertEqual(self.reader.get(url).status_code, 403)
        for i in range(35):
            self.fill(0, 100000+i*300)
        with connect() as db:
            self.assertEqual(db.execute("SELECT peak.scan_reviews()").fetchone()[0], 32)
        self.assertTrue(self.owner.get(URL).json()["pending"])
        scan_reviews()
        self.assertFalse(self.owner.get(URL).json()["pending"])
