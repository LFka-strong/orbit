"""Owner actions against the disposable cluster, after the browser drill provisions the owner."""
import os
import unittest
from concurrent.futures import ThreadPoolExecutor
from decimal import Decimal
from unittest.mock import patch
from uuid import uuid4

import psycopg
from cryptography.hazmat.primitives.asymmetric import rsa
from starlette.websockets import WebSocketDisconnect

from .auth import SESSION
from .test_auth_db import profile
from .test_sync import login, stream
from .test_telegram import ENV, TG, client, launch, signed_login
from .test_trading import ACCOUNTS, cycle, send

ROOT = "/api/trading/admin"
OWNER = 61003


def command(action, **fields):
    return dict(action=action, request_id=str(uuid4()), reason="testing", **fields)


def post(browser, target, payload, actor=OWNER):
    return browser.post(f"{ROOT}/users/{target}/operations", json=payload, headers={"X-Peak-Profile": str(actor)})


class OperationTest(unittest.TestCase):
    def setUp(self):
        self.assertTrue(os.environ.get("PG_CLUSTER_CONF_ROOT"))
        self.db = psycopg.connect(os.environ["MIGRATION_DATABASE_URL"], autocommit=True)
        self.addCleanup(self.db.close)
        self.assertEqual(self.db.info.dbname, "peak_ci")
        self.addCleanup(self.db.execute, "UPDATE peak.rollout SET mode='paused'")
        self.db.execute("UPDATE peak.rollout SET mode='open'")
        self.enterContext(patch.dict(os.environ, ENV))
        self.owner = self.enterContext(client())
        login(self.owner, OWNER)
        self.assertEqual(profile(self.owner)["adminRole"], "owner")

    def apply(self, target, payload, outcome="ok"):
        response = post(self.owner, target, payload)
        self.assertEqual(response.json()["outcome"], outcome)
        self.assertEqual(response.status_code, 200 if outcome == "ok" else 422 if outcome == "invalid" else 409)
        return response.json()

    def test_owner_only_and_exactly_once(self):
        tg = 81201
        with client() as trader, client() as admin, client() as support, client() as other:
            debit = command("adjust", amount="-10.12345678", expectedBalance="1000")
            self.assertEqual(post(trader, tg, debit).status_code, 401)
            login(trader, tg)
            for c, uid, role in [(admin, 81202, "admin"), (support, 81203, "support")]:
                login(c, uid)
                self.db.execute("INSERT INTO peak.admin_users(user_id,role) SELECT user_id,%s FROM peak.users "
                                "WHERE telegram_id=%s", (role, uid))
            for c, uid in [(trader, tg), (admin, 81202), (support, 81203)]:
                for payload in [debit, command("logout"), command("block"), command("unblock"),
                                command("gift", plan="base", size=10000),
                                command("reset", account=str(uuid4()), stage=0, expectedStage=0, expectedStatus="active")]:
                    self.assertEqual(post(c, tg, payload, uid).status_code, 403)
            self.assertNotIn("management", admin.get(f"{ROOT}/users/{tg}").json())
            self.assertEqual(post(self.owner, tg, debit, tg).status_code, 403)
            self.assertEqual(post(self.owner, tg, dict(debit, reason="")).status_code, 422)
            self.assertEqual(post(self.owner, tg, dict(debit, amount="1.000000001")).status_code, 422)
            self.assertEqual(post(self.owner, tg, dict(debit, amount=1.1)).status_code, 422)
            self.assertEqual(self.owner.post(f"{ROOT}/users/{tg}/operations", json=debit,
                             headers={"Origin": "https://other.test", "X-Peak-Profile": str(OWNER)}).status_code, 403)
            login(other, OWNER)
            with ThreadPoolExecutor(max_workers=2) as pool:
                results = list(pool.map(lambda c: post(c, tg, debit).json(), [self.owner, other]))
            self.assertEqual(results[0], results[1])
            self.assertEqual(results[0]["outcome"], "ok")
            self.assertEqual(Decimal(results[0]["after"]), Decimal("989.87654322"))
            self.assertEqual(self.apply(tg, debit), results[0])
            self.apply(tg, dict(debit, amount="10"), "conflict")
            self.apply(tg, command("adjust", amount="1", expectedBalance="1000"), "conflict")
            self.apply(tg, command("adjust", amount="-999", expectedBalance="989.87654322"), "insufficient")
            self.assertEqual(Decimal(profile(trader)["balance"]), Decimal("989.87654322"))
            card = self.owner.get(f"{ROOT}/users/{tg}?section=wallet").json()
            self.assertEqual([x["kind"] for x in card["items"]], ["adjustment", "welcome"])
            log = self.owner.get(ROOT+"/audit", params=dict(actor=OWNER, target=tg, action="adjust")).json()
            event, = [e for e in log["items"] if e["outcome"] == "ok"]
            self.assertEqual(Decimal(event["before"]), 1000)
            self.assertEqual(Decimal(event["after"]), Decimal("989.87654322"))
            self.assertEqual(Decimal(event["requested"]), Decimal("-10.12345678"))
            self.assertEqual(event["reason"], "testing")

    def test_block_logout_and_new_login(self):
        tg = 81204
        self.apply(OWNER, command("block"), "protected")
        with client() as web, client() as mini:
            key = rsa.generate_private_key(public_exponent=65537, key_size=2048)
            self.assertEqual(signed_login(web, key, id=tg).headers["location"], "/?login=ok")
            login(mini, tg)
            logout = command("logout")
            with stream(web) as first, stream(mini) as second:
                first.receive_json()
                second.receive_json()
                self.assertEqual(self.apply(tg, logout)["sessions"], 2)
                for ws in (first, second):
                    with self.assertRaises(WebSocketDisconnect) as closed:
                        ws.receive_json()
                    self.assertEqual(closed.exception.code, 4401)
            self.assertIsNone(profile(web))
            self.assertIsNone(profile(mini))
            login(web, tg)
            login(mini, tg)
            self.apply(tg, logout)
            self.assertIsNotNone(profile(web))
            self.assertEqual(self.apply(tg, command("block"))["sessions"], 2)
            for c in (web, mini):
                self.assertIsNone(profile(c))
                self.assertEqual(send(c, "demo").status_code, 401)
                self.assertEqual(c.post(TG+"mini", json={"initData": launch(tg, query=str(uuid4()))}).status_code, 423)
            self.assertEqual(signed_login(web, key, id=tg).headers["location"], "/?login=paused")
            self.apply(tg, command("unblock"))
            self.assertIsNone(profile(mini))
            login(web, tg)
            self.assertIsNotNone(profile(web))

    def test_gift_reset_engine_and_sync(self):
        tg = 81205
        with client() as web, client() as mini:
            key = rsa.generate_private_key(public_exponent=65537, key_size=2048)
            self.assertEqual(signed_login(web, key, id=tg).headers["location"], "/?login=ok")
            login(mini, tg)
            self.apply(tg, command("gift", plan="turbo", size=50000), "invalid")
            gift = command("gift", plan="base", size=25000)
            with stream(web) as first, stream(mini) as second:
                first.receive_json()
                second.receive_json()
                response = self.apply(tg, gift)
                aid = response["account"]
                self.assertEqual(self.apply(tg, gift), response)
                for ws in (first, second):
                    frame = ws.receive_json()
                    self.assertEqual(frame["wallet"], 1000)
                    account, = frame["accounts"]
                    self.assertEqual((account["id"], account["origin"], account["bal"]), (aid, "gift", 25000))
                self.apply(tg, command("adjust", amount="1.25", expectedBalance="1000"))
                for ws in (first, second):
                    self.assertEqual(ws.receive_json()["wallet"], 1001.25)
            cycle(100)
            order = dict(account_id=aid, sym="BTCUSDT", side=1, margin=500, lev=2)
            reset = dict(account=aid, stage=0, expectedStage=0, expectedStatus="active")
            self.assertEqual(send(web, "order", type="limit", price=90, **order).status_code, 202)
            self.apply(tg, command("reset", **reset), "pending")
            cycle(100)
            self.apply(tg, command("reset", **reset), "exposure")
            pending, = web.get(ACCOUNTS).json()[0]["orders"]
            self.assertEqual(send(web, "cancel", account_id=aid, order_id=pending["id"]).status_code, 202)
            self.assertEqual(send(web, "order", type="market", **order).status_code, 202)
            cycle(100)
            self.apply(tg, command("reset", **reset), "exposure")
            self.assertEqual(len(web.get(ACCOUNTS).json()[0]["positions"]), 1)
            self.assertEqual(send(web, "close_all", account_id=aid).status_code, 202)
            cycle(102)
            self.apply(tg, command("reset", **dict(reset, stage=1)), "conflict")
            restart = command("reset", **reset)
            fresh = self.apply(tg, restart)["account"]
            self.assertEqual(self.apply(tg, restart)["account"], fresh)
            self.apply(tg, command("reset", **reset), "conflict")
            cycle(102)
            old, new = web.get(ACCOUNTS).json()
            self.assertEqual((old["id"], old["status"], old["resetTo"]), (aid, "closed", fresh))
            self.assertEqual((new["id"], new["origin"], new["bal"]), (fresh, "reset", 25000))
            card = self.owner.get(f"{ROOT}/users/{tg}?account={aid}").json()
            self.assertEqual(card["performance"]["count"], 1)
            self.assertEqual({a["origin"] for a in card["accounts"]}, {"gift", "reset"})
            self.assertEqual([t["kind"] for t in card["items"]], ["adjustment", "welcome"])
            self.assertNotIn(self.owner.cookies[SESSION], self.owner.get(ROOT+"/audit").text)
