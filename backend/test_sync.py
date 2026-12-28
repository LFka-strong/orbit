"""Exercise the real websocket, API and engine in the isolated peak_ci cluster."""
import os
import unittest
from unittest.mock import patch
from uuid import uuid4

from starlette.websockets import WebSocketDisconnect

from .auth import SESSION
from .test_telegram import ENV, ORIGIN, TG, client, launch
from .test_trading import cycle, send


def stream(c, origin=ORIGIN):
    headers = {"origin": origin}
    if SESSION in c.cookies:
        headers["cookie"] = SESSION + "=" + c.cookies[SESSION]
    return c.websocket_connect("wss://peak.test/api/sync/live", headers=headers)


def login(c, uid):
    c.post(TG+"mini", json={"initData": launch(uid, query=str(uuid4()))}).raise_for_status()


@patch.dict(os.environ, ENV)
class SyncTest(unittest.TestCase):
    def test_isolation_and_revocation(self):
        with client() as c:
            with self.assertRaises(WebSocketDisconnect), stream(c):
                self.fail("anonymous stream")
            login(c, 41001)
            with self.assertRaises(WebSocketDisconnect), stream(c, "https://other.test"):
                self.fail("foreign origin")
            with stream(c) as ws:
                self.assertEqual(ws.receive_json()["telegramId"], "41001")
                c.post("/api/auth/logout").raise_for_status()
                login(c, 41002)
                with self.assertRaises(WebSocketDisconnect) as closed:
                    ws.receive_json()
                self.assertEqual(closed.exception.code, 4401)
                c.headers["X-Peak-Profile"] = "41001"
                self.assertEqual(send(c, "demo").status_code, 403)

    def test_devices_and_reconnect(self):
        with client() as web, client() as mini, client() as other:
            login(web, 42001)
            login(mini, 42001)
            login(other, 42002)
            settings = "/api/sync/settings"
            chart = dict(v=1, frame="15", inds=[dict(id="r", type="rsi", p={"n": 14})],
                         draw={"BTCUSDT": [dict(type="h", id="x", p=[dict(t=123, p=100)], color="#ffffff", w=2)]})
            body = dict(revision=0, chart=chart, name="Общий", pair="BTCUSDT")
            with stream(web) as a, stream(mini) as b:
                first = a.receive_json()
                self.assertEqual(first, b.receive_json())
                self.assertIsNone(first["base"])
                self.assertEqual(first["wallet"], 1000)
                self.assertEqual(web.put(settings, json=dict(body, wallet=0)).status_code, 422)
                self.assertEqual(web.put(settings, json=body).json(), {"revision": 1})
                self.assertEqual(mini.put(settings, json=dict(body, name="Старое")).status_code, 409)
                for ws in (a, b):
                    update = ws.receive_json()
                    self.assertEqual(update["base"], first["version"])
                    self.assertEqual(update["chart"], chart)
                    self.assertEqual(update["name"], "Общий")
                request = dict(request_id=str(uuid4()), plan="base", size=10000)
                send(web, "create", **request).raise_for_status()
                send(mini, "create", **request).raise_for_status()
                cycle(100)
                for ws in (a, b):
                    created = ws.receive_json()
                    self.assertEqual(created["wallet"], 900)
                    account, = created["accounts"]
                    self.assertTrue(account["balanceLog"])
                    self.assertTrue(account["curve"])
                    self.assertFalse(created["notes"][0]["read"])
                ids = [created["notes"][0]["id"]]
                other.post("/api/sync/read", json={"ids": ids}).raise_for_status()
                mini.post("/api/sync/read", json={"ids": ids}).raise_for_status()
                update = a.receive_json()
                self.assertTrue(update["notes"][0]["read"])
                self.assertNotIn("hist", update["accounts"][0])
            # Both devices miss events. A fresh connection always gets a complete baseline.
            order = dict(account_id=account["id"], sym="BTCUSDT", type="market", side=1, margin=500, lev=2)
            send(web, "order", **order).raise_for_status()
            cycle(100)
            send(web, "close_account", account_id=account["id"]).raise_for_status()
            cycle(101)
            with stream(mini) as b:
                restored = b.receive_json()
                self.assertIsNone(restored["base"])
                self.assertEqual(restored["chart"], chart)
                closed, = restored["accounts"]
                self.assertEqual(closed["status"], "closed")
                self.assertEqual(closed["hist"][0]["exit"], 101)
                self.assertEqual(len(closed["balanceLog"]), 3)
                self.assertTrue(closed["daily"])
            with stream(other) as stranger:
                own = stranger.receive_json()
                self.assertEqual(own["wallet"], 1000)
                self.assertEqual(own["chart"], {})
                for field in ("accounts", "notes", "certs", "payouts"):
                    self.assertEqual(own[field], [])
