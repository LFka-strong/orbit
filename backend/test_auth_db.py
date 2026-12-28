"""Run after test_postgres in the disposable cluster."""
import os
import unittest
from decimal import Decimal
from unittest.mock import patch

import psycopg
from cryptography.hazmat.primitives.asymmetric import rsa

from .auth import SESSION
from .db import user_transaction
from .test_telegram import AUTH, ENV, TG, client, launch, signed_login


def profile(browser):
    return browser.get(AUTH+"session").json()["profile"]


@patch.dict(os.environ, ENV)
class LoginTest(unittest.TestCase):
    def test_same_profile_and_revocation(self):
        key = rsa.generate_private_key(public_exponent=65537, key_size=2048)
        with client() as web, client() as mini, client() as other, client() as replay:
            response = signed_login(web, key)
            self.assertEqual(response.headers["location"], "/?login=ok")
            self.assertIn("HttpOnly", response.headers["set-cookie"])
            self.assertEqual(profile(web)["telegramId"], "23001")
            self.assertEqual(Decimal(profile(web)["balance"]), 1000)
            raw = {"initData": launch(23001, name="Алиса")}
            self.assertEqual(mini.post(TG+"mini", json=raw).status_code, 200)
            self.assertEqual(mini.post(TG+"mini", json=raw).status_code, 200)
            self.assertEqual(profile(mini), profile(web))
            self.assertEqual(profile(web)["name"], "Алиса")
            self.assertEqual(replay.post(TG+"mini", json=raw).status_code, 401)
            self.assertEqual(other.post(TG+"mini", json={"initData": launch(23002)}).status_code, 200)
            self.assertEqual(profile(other)["telegramId"], "23002")
            self.assertNotEqual(profile(web), profile(other))
            with psycopg.connect(os.environ["MIGRATION_DATABASE_URL"]) as db:
                self.assertEqual(db.info.dbname, "peak_ci")
                uid, = db.execute("SELECT user_id FROM peak.users WHERE telegram_id=23001").fetchone()
                self.assertEqual(db.execute("SELECT count(*) FROM peak.transactions WHERE user_id=%s",
                                            (uid,)).fetchone(), (1,))
                self.assertEqual(db.execute("SELECT count(*) FROM peak.accounts WHERE user_id=%s",
                                            (uid,)).fetchone(), (0,))
            with user_transaction(uid) as db:
                self.assertEqual(db.execute("SELECT telegram_id FROM peak.users").fetchall(), [(23001,)])
                self.assertEqual(db.execute("UPDATE peak.user_settings SET chart='{}' WHERE user_id<>%s",
                                            (uid,)).rowcount, 0)
            saved = web.cookies.get(SESSION)
            self.assertEqual(web.post(AUTH+"logout", headers={"Origin": "https://other.test"}).status_code, 403)
            self.assertIsNotNone(profile(web))
            self.assertEqual(web.post(AUTH+"logout").status_code, 200)
            self.assertIsNone(profile(web))
            replay.cookies.set(SESSION, saved)
            self.assertIsNone(profile(replay))
            self.assertIsNotNone(profile(mini))
            signed_login(web, key)
            self.assertEqual(Decimal(profile(web)["balance"]), 1000)
            self.assertEqual(mini.post(AUTH+"logout?everywhere=true").status_code, 200)
            self.assertIsNone(profile(web))
            self.assertIsNone(profile(mini))
            self.assertIsNotNone(profile(other))
            self.assertEqual(mini.post(TG+"mini", json=raw).status_code, 401)

    def test_expired_session(self):
        with client() as c:
            self.assertEqual(c.post(TG+"mini", json={"initData": launch(23003)}).status_code, 200)
            with psycopg.connect(os.environ["MIGRATION_DATABASE_URL"]) as db:
                self.assertEqual(db.info.dbname, "peak_ci")
                db.execute("""UPDATE peak.sessions SET created_at=now()-interval '2 days',
                              expires_at=now()-interval '1 day'
                              WHERE user_id=(SELECT user_id FROM peak.users WHERE telegram_id=23003)""")
            self.assertIsNone(profile(c))
