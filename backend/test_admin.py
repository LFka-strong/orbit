"""Exercise the desk on the disposable cluster after the rollout tests."""
import os
import unittest
from decimal import Decimal
from unittest.mock import patch
from uuid import uuid4

import psycopg
from psycopg.types.json import Jsonb

from .auth import SESSION, digest
from .db import connect
from .test_auth_db import profile
from .test_sync import login
from .test_telegram import AUTH, ENV, client

USERS = "/api/trading/admin/users"


@patch.dict(os.environ, ENV)
class AdminTest(unittest.TestCase):
    def setUp(self):
        self.assertTrue(os.environ.get("PG_CLUSTER_CONF_ROOT"))
        self.db = psycopg.connect(os.environ["MIGRATION_DATABASE_URL"], autocommit=True)
        self.addCleanup(self.db.close)
        self.assertEqual(self.db.info.dbname, "peak_ci")
        self.addCleanup(self.db.execute, "UPDATE peak.rollout SET mode='paused'")
        self.db.execute("UPDATE peak.rollout SET mode='open'")

    def grant(self, tg):
        return self.db.execute("""INSERT INTO peak.admin_users SELECT user_id FROM peak.users
                                  WHERE telegram_id=%s RETURNING user_id""", (tg,)).fetchone()[0]

    def test_permissions(self):
        journal = USERS + "/71002/trades"
        with client() as admin, client() as user, client() as replay:
            self.assertEqual(admin.get(USERS).status_code, 401)
            login(admin, 71001)
            login(user, 71002)
            self.assertNotIn("admin", profile(admin))
            uid = self.grant(71001)
            self.assertTrue(profile(admin)["admin"])
            self.assertNotIn("admin", profile(user))
            for path in (USERS, journal):
                self.assertEqual(user.get(path, headers={"X-Peak-Profile": "71001"}).status_code, 403)
                response = admin.get(path)
                self.assertEqual(response.status_code, 200)
                self.assertEqual(response.headers["cache-control"], "no-store")
            self.assertEqual(admin.get(journal).json()["items"], [])
            self.assertEqual(admin.get(USERS + "/99999999/trades").status_code, 404)
            with connect() as db:
                ticket = digest(user.cookies[SESSION])
                db.execute("SELECT set_config('peak.user_id',%s,true)", (str(uid),))
                self.assertEqual(db.execute("SELECT * FROM peak.admin_people(%s,'',NULL,0)",
                                            (ticket,)).fetchall(), [])
                self.assertEqual(db.execute("SELECT * FROM peak.admin_activity(%s,61001,false,NULL,'',0)",
                                            (ticket,)).fetchall(), [])
                with self.assertRaises(psycopg.errors.InsufficientPrivilege), db.transaction():
                    db.execute("INSERT INTO peak.admin_users VALUES (%s)", (uuid4(),))
            self.db.execute("UPDATE peak.rollout SET mode='pilot',pilot_ids=ARRAY[71002]::bigint[]")
            self.assertEqual(admin.get(journal).status_code, 403)
            self.db.execute("UPDATE peak.rollout SET mode='paused'")
            self.assertEqual(admin.get(USERS).status_code, 403)
            self.db.execute("UPDATE peak.rollout SET mode='open'")
            self.db.execute("DELETE FROM peak.admin_users WHERE user_id=%s", (uid,))
            self.assertNotIn("admin", profile(admin))
            self.assertEqual(admin.get(journal).status_code, 403)
            self.grant(71001)
            replay.cookies.set(SESSION, admin.cookies[SESSION])
            admin.post(AUTH + "logout").raise_for_status()
            self.assertEqual(replay.get(journal).status_code, 401)

    def test_directory_and_full_history(self):
        with client() as admin:
            login(admin, 72001)
            self.grant(72001)
            self.db.execute("""INSERT INTO peak.users(telegram_id,display_name)
                               SELECT n,'Трейдер ЖЁЛТЫЙ' FROM generate_series(72002,72027) n""")
            uid, = self.db.execute("SELECT user_id FROM peak.users WHERE telegram_id=72002").fetchone()
            page = admin.get(USERS, params=dict(q="Жёлтый", page=2)).json()
            self.assertEqual(page["total"], 26)
            self.assertEqual(len(page["items"]), 1)
            person = page["items"][0]
            self.assertEqual(set(person), {"telegramId", "name", "registered", "accounts", "positions", "trades", "net"})
            self.assertEqual(person["telegramId"], "72002")
            self.assertEqual(person["accounts"], 0)
            create = """INSERT INTO peak.accounts(user_id,plan,size,balance,status)
                        VALUES (%s,'base',10000,10000,%s) RETURNING account_id"""
            archive, = self.db.execute(create, (uid, "closed")).fetchone()
            active, = self.db.execute(create, (uid, "active")).fetchone()
            add = """INSERT INTO peak.trades(user_id,account_id,symbol,side,quantity,entry_price,
                       exit_price,fees,funding,net,opened_at,closed_at,details)
                     SELECT %s,%s,%s,1,0.5,102,105,0.15,0.01,1.34,
                       now()-interval '90061 seconds',now(),%s FROM generate_series(1,%s)"""
            self.db.execute(add, (uid, archive, "BTCUSDT", Jsonb(dict(initialQty=2, initialEntry=100)), 1001))
            self.db.execute(add, (uid, active, "SOLUSDT", Jsonb({}), 1))
            pid = uuid4()
            self.db.execute("""INSERT INTO peak.positions(user_id,account_id,id,symbol,side,quantity,entry_price,margin)
                               VALUES (%s,%s,%s,'ETHUSDT',-1,3,200,100)""", (uid, active, pid))
            self.db.execute("UPDATE peak.accounts SET progress=%s WHERE account_id=%s",
                            (Jsonb(dict(positions=[dict(id=str(pid), initialQty=1.5, initialEntry=210)])), active))
            journal = USERS + "/72002/trades"
            data = admin.get(journal, params=dict(account=str(archive), page=41)).json()
            self.assertEqual(data["total"], 1001)
            self.assertEqual(len(data["items"]), 1)
            self.assertEqual(len(data["accounts"]), 2)
            self.assertEqual(data["profile"], admin.get(USERS + "?q=72002").json()["items"][0])
            self.assertEqual(Decimal(data["profile"]["net"]), Decimal("1.34") * 1002)
            trade, = data["items"]
            self.assertEqual(trade["seconds"], 90061)
            self.assertEqual(trade["pair"], "BTCUSDT")
            self.assertEqual([Decimal(trade[k]) for k in ("initialValue", "quantity", "entry", "exit", "net")],
                             [200, Decimal("0.5"), 102, 105, Decimal("1.34")])
            self.assertIsNone(admin.get(journal + "?pair=SOLUSDT").json()["items"][0]["initialQty"])
            self.assertEqual(admin.get(USERS + "/72003/trades?account=" + str(active)).json()["items"], [])
            live, = admin.get(journal + "?state=open").json()["items"]
            self.assertEqual(live["side"], -1)
            self.assertEqual(Decimal(live["initialValue"]), 315)
            self.assertTrue(all(live[key] is None for key in ("closed", "exit", "seconds", "net")))
