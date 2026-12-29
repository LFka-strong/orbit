"""Exercise the desk on the disposable cluster after the rollout tests."""
import os
import unittest
from datetime import datetime, timedelta
from decimal import Decimal
from unittest.mock import patch
from uuid import uuid4

import psycopg
from psycopg.types.json import Jsonb

from .admin import dashboard_window
from .auth import SESSION, digest
from .db import connect
from .test_auth_db import profile
from .test_sync import login, stream
from .test_telegram import AUTH, ENV, client

DASH = "/api/trading/admin/dashboard"
POSITIONS = "/api/trading/admin/positions"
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
            for path in (USERS, journal, DASH, POSITIONS, USERS + "/71002"):
                self.assertEqual(replay.get(path).status_code, 401)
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
                self.assertIsNone(db.execute("SELECT peak.admin_positions(%s)", (ticket,)).fetchone()[0])
                self.assertIsNone(db.execute("SELECT peak.admin_dashboard(%s,now(),now(),true)",
                                             (ticket,)).fetchone()[0])
                self.assertIsNone(db.execute("SELECT peak.admin_profile(%s,71001,0)",
                                             (ticket,)).fetchone()[0])
                self.assertIsNone(db.execute("SELECT peak.admin_performance(%s,61001,account_id,now(),now()) "
                                             "FROM peak.admin_accounts(%s,61001)",
                                             (ticket, digest(admin.cookies[SESSION]))).fetchone()[0])
                with self.assertRaises(psycopg.errors.InsufficientPrivilege), db.transaction():
                    db.execute("INSERT INTO peak.admin_users VALUES (%s)", (uuid4(),))
            self.db.execute("UPDATE peak.rollout SET mode='pilot',pilot_ids=ARRAY[71002]::bigint[]")
            self.assertEqual(admin.get(journal).status_code, 403)
            self.db.execute("UPDATE peak.rollout SET mode='paused'")
            self.assertEqual(admin.get(USERS).status_code, 403)
            self.db.execute("UPDATE peak.rollout SET mode='open'")
            self.db.execute("DELETE FROM peak.admin_users WHERE user_id=%s", (uid,))
            self.assertNotIn("admin", profile(admin))
            self.assertEqual(admin.get(DASH).status_code, 403)
            self.assertEqual(admin.get(POSITIONS).status_code, 403)
            self.assertEqual(admin.get(journal).status_code, 403)
            self.grant(71001)
            replay.cookies.set(SESSION, admin.cookies[SESSION])
            admin.post(AUTH + "logout").raise_for_status()
            self.assertEqual(replay.get(journal).status_code, 401)
            self.assertEqual(replay.get(DASH).status_code, 401)

    def test_roles_and_audit(self):
        roles = "/api/trading/admin/roles"
        audit = "/api/trading/admin/audit"
        case = "/api/trading/admin/support/61001"
        with client() as owner, client() as admin, client() as support, client() as ordinary:
            for c, tg in [(owner, 61003), (admin, 79002), (support, 79003), (ordinary, 79004)]:
                login(c, tg)
            if self.db.execute("SELECT 1 FROM peak.admin_users WHERE role='owner'").fetchone() is None:
                self.db.execute("SELECT peak.bootstrap_owner(61003)")
            self.assertEqual(profile(owner)["adminRole"], "owner")
            with self.assertRaises(psycopg.errors.RaiseException):
                self.db.execute("SELECT peak.bootstrap_owner(79002)")
            with self.assertRaises(psycopg.errors.CheckViolation):
                self.db.execute("DELETE FROM peak.admin_users WHERE role='owner'")

            def edit(who, tg, expected, role, actor="61003", **extra):
                return who.post(f"{roles}/{tg}", headers={"X-Peak-Profile": actor},
                                json=dict(expected=expected, role=role, reason="review", **extra))

            self.assertEqual(edit(owner, 61003, "owner", "none").json()["outcome"], "last_owner")
            self.assertEqual(edit(owner, 79002, "none", "admin", actor="79002").status_code, 403)
            self.assertEqual(edit(owner, 79002, "none", "admin", token="forbidden").status_code, 422)
            self.assertEqual(owner.post(roles+"/79002", headers={"Origin": "https://other.test",
                             "X-Peak-Profile": "61003"}, json=dict(expected="none", role="admin",
                             reason="review")).status_code, 403)
            self.assertEqual(edit(owner, 79002, "none", "admin").status_code, 200)
            self.assertEqual(edit(owner, 79002, "none", "admin").status_code, 409)
            self.assertEqual(edit(owner, 79003, "none", "support").status_code, 200)
            self.assertEqual(profile(support)["adminRole"], "support")
            self.assertEqual(profile(admin)["adminRole"], "admin")
            for c in (admin, support, ordinary):
                for path in (roles, roles+"?target=61001", audit):
                    self.assertEqual(c.get(path).status_code, 403)
                self.assertEqual(edit(c, 79002, "admin", "owner", actor=profile(c)["telegramId"]).status_code, 403)
            self.assertEqual(ordinary.get(case).status_code, 403)
            minimal = support.get(case).json()
            self.assertEqual(set(minimal), {"name", "telegramId", "accounts"})
            self.assertEqual(set(minimal["accounts"][0]), {"ref", "status", "stage", "plan", "demo"})
            for path in (DASH, POSITIONS, USERS, USERS+"/61001", USERS+"/61001/trades"):
                self.assertEqual(owner.get(path).status_code, 200)
                self.assertEqual(admin.get(path).status_code, 200)
                self.assertEqual(support.get(path).status_code, 403)
                self.assertEqual(ordinary.get(path).status_code, 403)
            with connect() as db:
                ticket = digest(support.cookies[SESSION])
                self.assertIsNone(db.execute("SELECT peak.admin_positions(%s)", (ticket,)).fetchone()[0])
                self.assertFalse(db.execute("SELECT peak.is_owner(%s)", (ticket,)).fetchone()[0])
                for sql in ("SELECT peak.bootstrap_owner(79002)", "UPDATE peak.admin_audit SET reason='x'",
                            "DELETE FROM peak.admin_audit", "SELECT * FROM peak.admin_audit",
                            "UPDATE peak.admin_users SET role='owner'"):
                    with self.assertRaises(psycopg.errors.InsufficientPrivilege), db.transaction():
                        db.execute(sql)
            with stream(admin) as active:
                self.assertEqual(active.receive_json()["adminRole"], "admin")
                self.assertEqual(edit(owner, 79002, "admin", "none").status_code, 200)
                self.assertEqual(active.receive_json(), {"ping": True, "adminRole": None})
                self.assertEqual(admin.get(POSITIONS).status_code, 403)
                self.assertNotIn("admin", profile(admin))
            with stream(support) as active:
                self.assertEqual(active.receive_json()["adminRole"], "support")
                self.assertEqual(edit(owner, 79003, "support", "owner").status_code, 200)
                self.assertEqual(active.receive_json()["adminRole"], "owner")
                self.assertEqual(edit(support, 79003, "owner", "admin", actor="79003").json()["outcome"], "self")
                self.assertEqual(edit(owner, 79003, "owner", "none").status_code, 200)
            self.assertEqual(support.get(case).status_code, 403)
            self.assertEqual(owner.get(audit+"?start=2026-04-04&end=2026-04-03").status_code, 422)
            query = audit+"?actor=61003&target=79002&action=revoke"
            response = owner.get(query+"&start=2000-01-01&end=2100-01-01")
            self.assertEqual(response.headers["cache-control"], "no-store")
            self.assertEqual(response.json()["total"], 1)
            event, = response.json()["items"]
            self.assertTrue(event.pop("at"))
            self.assertEqual(event, dict(actor="61003", target="79002", action="revoke", outcome="ok",
                                        reason="review", requested="none", before="admin", after=None))
            self.assertEqual(owner.get(query+"&end=2000-01-01").json()["total"], 0)
            refused = owner.get(audit+"?actor=79002&action=change").json()["items"][0]
            self.assertEqual(refused["outcome"], "denied")
            self.assertNotIn(owner.cookies[SESSION], owner.get(audit).text)
            self.assertEqual(owner.delete(audit).status_code, 405)
            self.db.execute("UPDATE peak.rollout SET mode='paused'")
            self.assertEqual(edit(owner, 79002, "none", "owner").status_code, 403)
            self.assertEqual(owner.get(audit).status_code, 403)
            owner.post(AUTH + "logout").raise_for_status()
            self.assertEqual(edit(owner, 79002, "none", "owner").status_code, 401)

    def test_dashboard_presence(self):
        with client() as admin, client() as web, client() as mini:
            login(admin, 73001)
            self.grant(73001)
            login(web, 73002)
            login(mini, 73002)

            def online():
                return admin.get(DASH).json()["online"]

            self.assertEqual(online(), 0)
            with stream(web) as first:
                first.receive_json()
                with stream(mini) as duplicate, stream(admin) as third:
                    duplicate.receive_json()
                    third.receive_json()
                    self.assertEqual(online(), 2)
                self.assertEqual(online(), 1)
            self.assertEqual(online(), 0)

    def test_dashboard_calendar_and_ledger(self):
        midnight = datetime.fromisoformat("2026-03-01T21:00:00+00:00")
        for period in ("day", "week"):
            start, end = dashboard_window(midnight, period, 0)
            self.assertEqual(start.isoformat(), "2026-03-02T00:00:00+03:00")
            self.assertEqual(start, end)
        leap, march = dashboard_window(datetime.fromisoformat("2024-03-10T12:00:00+00:00"), "month", 1)
        self.assertEqual(march-leap, timedelta(days=29))
        with client() as admin, client() as trader:
            login(admin, 74001)
            self.grant(74001)
            login(trader, 74002)
            self.assertEqual(admin.get(DASH + "?period=year").status_code, 422)
            self.assertEqual(admin.get(DASH + "?offset=-1").status_code, 422)
            # A past month is independent of test execution time and current trading data.
            url = DASH + "?period=month&offset=100"
            empty = admin.get(url).json()
            start = datetime.fromisoformat(empty["start"])
            end = datetime.fromisoformat(empty["end"])
            self.assertEqual(start.hour, 0)
            self.assertEqual(start.utcoffset(), timedelta(hours=3))
            self.assertEqual(len(empty["points"]), (end-start).days)
            self.assertEqual(empty["recent"], [])
            self.assertEqual(empty["closures"], 0)
            self.assertEqual(Decimal(empty["net"]), 0)
            uid, = self.db.execute("UPDATE peak.users SET created_at=%s WHERE telegram_id=74002 RETURNING user_id",
                                   (start,)).fetchone()

            def account(plan="base", stage=0, status="active", **fields):
                return self.db.execute("""INSERT INTO peak.accounts(user_id,plan,stage,status,size,balance,progress)
                    VALUES (%s,%s,%s,%s,10000,10000,%s) RETURNING account_id""",
                    (uid, plan, stage, status, Jsonb(fields))).fetchone()[0]

            live = account(stage=1)
            funded = account("fast", 1)
            demo = account(demo=True)
            account("turbo")
            account("tour")
            closed_ms = int(start.timestamp()*1000)
            failed = account(status="failed", closed=closed_ms)
            account(status="failed", closed=closed_ms-1)
            account(status="closed", closed=closed_ms)
            account(status="failed", closed=closed_ms, demo=True)
            account("fast", 1, "failed", closed=closed_ms)
            for aid, title in ((live, "Этап 1 пройден"), (funded, "Этап 1 пройден"),
                               (funded, "Выплата"), (demo, "Этап 1 пройден")):
                self.db.execute("""INSERT INTO peak.certificates(user_id,account_id,title,issued_at)
                                   VALUES (%s,%s,%s,%s)""", (uid, aid, title, start))
            opened = start-timedelta(hours=2)
            for closed, net in ((start-timedelta(milliseconds=1), "50"), (start, "1.34000001"),
                                (start+timedelta(days=1), "-0.20000002"), (end, "100")):
                self.db.execute("""INSERT INTO peak.trades(user_id,account_id,symbol,side,quantity,entry_price,
                    exit_price,fees,funding,net,opened_at,closed_at)
                    VALUES (%s,%s,'BTCUSDT',1,0.5,102,105,0.15,0.01,%s,%s,%s)""",
                    (uid, failed, net, opened, closed))
            data = admin.get(url).json()
            self.assertEqual(data["active"], empty["active"]+1)
            self.assertEqual(data["users"], admin.get(USERS).json()["total"])
            self.assertEqual((data["passed"], data["failed"]), (2, 1))
            self.assertEqual((data["registrations"], data["closures"]), (1, 2))
            self.assertEqual([p["closures"] for p in data["points"][:3]], [1, 1, 0])
            self.assertEqual(Decimal(data["net"]), Decimal("1.13999999"))
            journal = admin.get(USERS + "/74002/trades").json()["items"]
            expected = [r["net"] for r in journal if start <= datetime.fromisoformat(r["closed"]) < end]
            self.assertEqual([r["net"] for r in data["recent"]], expected)
            self.assertEqual(sum(map(Decimal, expected)), Decimal(data["net"]))
            self.assertEqual(data["recent"][0]["telegramId"], "74002")

    def test_profile_login_wallet_and_empty_state(self):
        with client() as admin, client() as trader:
            login(admin, 75001)
            self.grant(75001)
            login(trader, 75002)
            url = USERS + "/75002"
            first = admin.get(url).json()
            self.assertEqual(first["accounts"], [])
            self.assertIsNone(first["performance"])
            self.assertEqual(Decimal(first["balance"]), 1000)
            self.assertEqual(first["items"][0]["kind"], "welcome")
            self.assertIsNotNone(first["lastLogin"])
            uid, = self.db.execute("SELECT user_id FROM peak.users WHERE telegram_id=75002").fetchone()
            self.db.execute("DELETE FROM peak.sessions WHERE user_id=%s", (uid,))
            self.assertEqual(admin.get(url).json()["lastLogin"], first["lastLogin"])
            login(trader, 75002)
            self.assertGreater(datetime.fromisoformat(admin.get(url).json()["lastLogin"]),
                               datetime.fromisoformat(first["lastLogin"]))
            self.db.execute("""INSERT INTO peak.transactions(user_id,operation_id,kind,amount,balance_after,created_at)
                               SELECT %s,gen_random_uuid(),'challenge',-1,1000-n,now()+n*interval '1 second'
                               FROM generate_series(1,25) n""", (uid,))
            self.db.execute("UPDATE peak.wallets SET balance=975 WHERE user_id=%s", (uid,))
            wallet = admin.get(url + "?section=wallet").json()
            self.assertEqual((wallet["total"], len(wallet["items"])), (26, 25))
            self.assertEqual(wallet["items"][0]["balance"], wallet["balance"])
            self.assertEqual(Decimal(wallet["items"][0]["amount"]), -1)
            self.assertEqual(admin.get(url + "?section=wallet&page=2").json()["items"], first["items"])
            self.db.execute("INSERT INTO peak.users(telegram_id) VALUES (75003)")
            legacy = admin.get(USERS + "/75003").json()
            self.assertIsNone(legacy["lastLogin"])
            self.assertIsNone(legacy["balance"])
            self.assertEqual(legacy["items"], [])
            self.assertEqual(admin.get(USERS + "/99999999").status_code, 404)

    def test_profile_archived_account_and_drawdown(self):
        with client() as admin, client() as trader:
            login(admin, 76001)
            self.grant(76001)
            login(trader, 76002)
            url = USERS + "/76002"
            uid, = self.db.execute("SELECT user_id FROM peak.users WHERE telegram_id=76002").fetchone()
            start = datetime.fromisoformat("2021-08-03T00:00:00+03:00")
            stop = start + timedelta(days=1)
            state = Jsonb(dict(closed=int(stop.timestamp()*1000), reason="Дневная просадка"))
            account, = self.db.execute("""INSERT INTO peak.accounts
                (user_id,plan,size,balance,stage,status,progress,created_at)
                VALUES (%s,'base',10000,9200,1,'failed',%s,%s) RETURNING account_id""",
                (uid, state, start)).fetchone()
            self.assertEqual(admin.get(USERS + "/76001?account=" + str(account)).status_code, 404)
            self.assertEqual(admin.get(url + "?period=invalid").status_code, 422)
            empty = admin.get(url).json()
            self.assertEqual(empty["accounts"][0]["reason"], "Дневная просадка")
            self.assertEqual(empty["accounts"][0]["stage"], 1)
            self.assertEqual(empty["performance"]["count"], 0)
            self.assertIsNone(empty["performance"]["drawdown"])
            self.assertEqual(empty["performance"]["points"], [])
            self.db.execute("""INSERT INTO peak.equity_history(user_id,account_id,recorded_at,equity,kind)
                SELECT %s,%s,%s::timestamptz+n*interval '1 second',
                       CASE n WHEN 101 THEN 11000 WHEN 102 THEN 8800 WHEN 103 THEN 1 ELSE 10000 END,
                       CASE n WHEN 103 THEN 'replay' WHEN 104 THEN 'gap' ELSE 'live' END
                FROM generate_series(0,2000) n""", (uid, account, start))
            for seconds, net in ((60, "4.21"), (180, "-1.00"), (240, "0.00")):
                self.db.execute("""INSERT INTO peak.trades(user_id,account_id,symbol,side,quantity,entry_price,
                    exit_price,fees,funding,net,opened_at,closed_at)
                    VALUES (%s,%s,'ETHUSDT',1,0.5,102,105,0.15,0.01,%s,%s,%s)""",
                    (uid, account, net, start, start+timedelta(seconds=seconds)))
            stats = admin.get(url + "?account=" + str(account)).json()["performance"]
            self.assertEqual((stats["count"], stats["wins"], stats["meanMs"]), (3, 1, 160000))
            self.assertEqual(Decimal(stats["grossProfit"]), Decimal("4.21"))
            self.assertEqual(Decimal(stats["grossLoss"]), 1)
            self.assertAlmostEqual(stats["drawdown"], 0.2)
            self.assertTrue(stats["gaps"])
            values = [p[1] for p in stats["points"]]
            self.assertLess(len(values), 2000)
            self.assertEqual((min(values), max(values)), (8800, 11000))
            self.assertEqual(admin.get(url + "?period=1d").json()["performance"]["count"], 0)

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
            profile_data = admin.get(USERS + "/72002?account=" + str(archive)).json()
            self.assertEqual(profile_data["performance"]["count"], 1001)
            self.assertEqual(Decimal(profile_data["performance"]["grossLoss"]), 0)
            self.assertEqual(admin.get(USERS + "/72002").json()["performance"]["accountId"], str(active))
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
