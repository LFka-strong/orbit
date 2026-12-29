"""Exercise the built site over loopback HTTPS/WSS. No production keys or external providers."""
import base64
import hashlib
import os
import socket
import subprocess
import threading
import time
import unittest
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest.mock import patch
from urllib.parse import parse_qs, urlencode, urlsplit

import httpx
import jwt
import psycopg
import uvicorn
from cryptography.hazmat.primitives.asymmetric import rsa
from fastapi.staticfiles import StaticFiles

from . import telegram
from .app import app
from .test_sync import login
from .test_telegram import ENV, client, launch


class BrowserTest(unittest.TestCase):
    def test_https_cutover(self):
        self.assertTrue(os.environ.get("PG_CLUSTER_CONF_ROOT"))
        with psycopg.connect(os.environ["MIGRATION_DATABASE_URL"], autocommit=True) as db:
            self.assertEqual(db.info.dbname, "peak_ci")
            db.execute("UPDATE peak.rollout SET mode='pilot', pilot_ids=ARRAY[61001,61002,61003]::bigint[]")
            with patch.dict(os.environ, ENV), client() as inspector:
                login(inspector, 61002)
                login(inspector, 61003)
            db.execute("INSERT INTO peak.admin_users SELECT user_id FROM peak.users WHERE telegram_id=61002")
            db.execute("SELECT peak.bootstrap_owner(61003)")
            # A separate fixture user, never signed in on any of the browser clients.
            db.execute("""WITH fixture AS (
                INSERT INTO peak.users(telegram_id) VALUES(61515) RETURNING user_id
            ), a AS (
                INSERT INTO peak.accounts(user_id,plan,size,balance,status)
                SELECT user_id,'base',5000,5000,'closed' FROM fixture
                RETURNING user_id,account_id)
                INSERT INTO peak.trades(user_id,account_id,symbol,side,quantity,entry_price,exit_price,
                                        fees,funding,net,opened_at,closed_at)
                SELECT user_id,account_id,'ETHUSDT',1,1,100,101,0,0,1,'2024-01-03','2024-01-03 00:00:04' FROM a""")
            while db.execute("SELECT peak.scan_reviews()").fetchone()[0]:
                pass
            self.run_clients()
            uid, = db.execute("SELECT user_id FROM peak.users WHERE telegram_id=61001").fetchone()
            self.assertEqual(db.execute("SELECT balance FROM peak.wallets WHERE user_id=%s", (uid,)).fetchone(), (780,))
            self.assertEqual(db.execute("SELECT count(*) FROM peak.transactions WHERE user_id=%s", (uid,)).fetchone(), (2,))
            self.assertEqual(db.execute("SELECT preferences,chart FROM peak.user_settings WHERE user_id=%s",
                                        (uid,)).fetchone(), ({}, {}))
            trade, = db.execute("SELECT details FROM peak.trades WHERE user_id=%s", (uid,)).fetchall()
            self.assertEqual(trade[0]["exit"], 110)
            self.assertEqual(trade[0]["reason"], "Тейк-профит")
            db.execute("UPDATE peak.rollout SET mode='paused'")

    def run_clients(self):
        key = rsa.generate_private_key(public_exponent=65537, key_size=2048)
        authorize = telegram.authorization
        codes = {}

        def local_provider(config):
            url, flow = authorize(config)
            query = parse_qs(urlsplit(url).query)
            code = os.urandom(16).hex()
            codes[code] = (query["nonce"][0], query["code_challenge"][0])
            return config.callback + "?" + urlencode(dict(state=query["state"][0], code=code)), flow

        def token_endpoint(url, *, data, **kwargs):
            self.assertEqual(url, telegram.ISSUER + "/token")
            nonce, challenge = codes.pop(data["code"])
            actual = hashlib.sha256(data["code_verifier"].encode()).digest()
            self.assertEqual(base64.urlsafe_b64encode(actual).decode().rstrip("="), challenge)
            now = int(time.time())
            claims = dict(iss=telegram.ISSUER, sub="test", id=61001, aud="123", iat=now,
                          exp=now+120, nonce=nonce, name="Pilot")
            token = jwt.encode(claims, key, algorithm="RS256", headers={"kid": "test-key"})
            return httpx.Response(200, json={"id_token": token}, request=httpx.Request("POST", url))

        with TemporaryDirectory() as temp, socket.socket() as sock:
            cert, secret = str(Path(temp) / "cert"), str(Path(temp) / "key")
            subprocess.run(["openssl", "req", "-x509", "-nodes", "-newkey", "rsa:2048", "-days", "1",
                            "-subj", "/CN=localhost", "-out", cert, "-keyout", secret],
                           check=True, stderr=subprocess.PIPE)
            sock.bind(("127.0.0.1", 0))
            origin = "https://127.0.0.1:" + str(sock.getsockname()[1])
            app.mount("/", StaticFiles(directory="dist", html=True))
            server = uvicorn.Server(uvicorn.Config(app, ssl_keyfile=secret, ssl_certfile=cert,
                                                  access_log=False, log_level="warning"))
            with patch.dict(os.environ, {**ENV, "PEAK_ORIGIN": origin}), \
                    patch.object(telegram, "authorization", local_provider), \
                    patch.object(telegram.httpx, "post", token_endpoint), \
                    patch.object(telegram.KEYS, "get_signing_key_from_jwt") as lookup:
                lookup.return_value.key = key.public_key()
                thread = threading.Thread(target=server.run, kwargs={"sockets": [sock]}, daemon=True)
                thread.start()
                try:
                    for _ in range(100):
                        if server.started:
                            break
                        time.sleep(.05)
                    self.assertTrue(server.started)
                    subprocess.run(["node", "backend/browser-drill.cjs", origin,
                                    launch(61001, name="Pilot"), launch(61002, name="Inspector"),
                                    launch(61003, name="Owner")],
                                   check=True, timeout=90)
                finally:
                    server.should_exit = True
                    thread.join(timeout=10)
