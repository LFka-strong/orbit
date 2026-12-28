import base64
import hashlib
import hmac
import json
import os
import time
import unittest
from unittest.mock import patch
from urllib.parse import parse_qs, urlencode, urlsplit

import httpx
import jwt
from cryptography.hazmat.primitives.asymmetric import rsa
from fastapi.testclient import TestClient

from . import telegram
from .app import app

ORIGIN = "https://peak.test"
ENV = dict(PEAK_ORIGIN=ORIGIN, TELEGRAM_CLIENT_ID="123", TELEGRAM_CLIENT_SECRET="fixture-secret",
           TELEGRAM_BOT_TOKEN="123:fixture")
HEADERS = {"Origin": ORIGIN}
AUTH = "/api/auth/"
TG = AUTH + "telegram/"


def client():
    return TestClient(app, base_url=ORIGIN, headers=HEADERS, follow_redirects=False)


def launch(uid, age=0, name="Тест", query="first"):
    data = {"auth_date": str(int(time.time()) - age), "query_id": query,
            "user": json.dumps({"id": uid, "first_name": name}, ensure_ascii=False)}
    key = hmac.new(b"WebAppData", ENV["TELEGRAM_BOT_TOKEN"].encode(), hashlib.sha256).digest()
    msg = "\n".join(f"{k}={v}" for k, v in sorted(data.items()))
    return urlencode(dict(data, hash=hmac.new(key, msg.encode(), hashlib.sha256).hexdigest()))


def begin(browser):
    response = browser.post(TG + "start")
    assert response.status_code == 303
    location = urlsplit(response.headers["location"])
    assert location.netloc == "oauth.telegram.org"
    return {k: v[0] for k, v in parse_qs(location.query).items()}


def callback(browser, query, **params):
    return browser.get(TG + "callback", params={"state": query["state"], **params})


def signed_login(browser, key, *, verification_key=None, **overrides):
    query = begin(browser)
    now = int(time.time())
    claims = dict(iss=telegram.ISSUER, aud="123", sub="unrelated-subject", id=23001, name="Alice",
                  iat=now, exp=now+120, nonce=query["nonce"])
    claims.update(overrides)
    token = jwt.encode(claims, key, algorithm="RS256", headers={"kid": "test-key"})
    reply = httpx.Response(200, json={"id_token": token}, request=httpx.Request("POST", telegram.ISSUER))
    with patch.object(telegram.KEYS, "get_signing_key_from_jwt") as lookup, patch.object(
            telegram.httpx, "post", return_value=reply) as post:
        lookup.return_value.key = verification_key or key.public_key()
        result = callback(browser, query, code="fake-code")
        assert post.call_args.kwargs["headers"]["Accept-Encoding"] == "identity"
        data = post.call_args.kwargs["data"]
        challenge = base64.urlsafe_b64encode(hashlib.sha256(data["code_verifier"].encode()).digest())
        assert challenge.decode().rstrip("=") == query["code_challenge"]
        assert data["redirect_uri"] == ORIGIN + TG + "callback"
        return result


@patch.dict(os.environ, ENV)
class TelegramTest(unittest.TestCase):
    def test_bad_launch(self):
        with client() as c:
            raw = launch(10)
            for bad in (launch(10, age=400), launch(10, age=-100), launch(-1), "junk",
                        raw + "&auth_date=0", raw.replace("first", "tampered")):
                self.assertEqual(c.post(TG+"mini", json={"initData": bad}).status_code, 401)
            self.assertEqual(c.post(TG+"mini", json={"initData": raw, "wallet": 1}).status_code, 422)
            self.assertEqual(c.post(TG+"mini", json={"initData": raw},
                                    headers={"Origin": "https://other.test"}).status_code, 403)

    def test_cancel_and_state(self):
        with client() as c, patch.object(telegram, "exchange") as exchange:
            query = begin(c)
            self.assertEqual(query["scope"], "openid profile")
            self.assertEqual(query["redirect_uri"], ORIGIN + TG + "callback")
            self.assertEqual(callback(c, query, error="access_denied").headers["location"], "/?login=cancelled")
            self.assertEqual(callback(c, query, code="x").headers["location"], "/?login=failed")
            query = begin(c)
            self.assertEqual(callback(c, query, code="x", state="other").headers["location"], "/?login=failed")
            exchange.assert_not_called()

    def test_invalid_claims_and_signature(self):
        key = rsa.generate_private_key(public_exponent=65537, key_size=2048)
        with client() as c, patch("backend.auth.issue_session") as issue:
            for change in ({"exp": 1}, {"iss": "wrong"}, {"aud": "other"}, {"nonce": "wrong"}, {"id": None}):
                self.assertEqual(signed_login(c, key, **change).headers["location"], "/?login=failed")
            other = rsa.generate_private_key(public_exponent=65537, key_size=2048)
            bad = signed_login(c, other, verification_key=key.public_key())
            self.assertEqual(bad.headers["location"], "/?login=failed")
            issue.assert_not_called()
            self.assertEqual(signed_login(c, key).headers["location"], "/?login=ok")
            self.assertEqual(issue.call_args.args[2], (23001, "Alice"))

    def test_decimal_string_id_from_verified_oidc_only(self):
        key = rsa.generate_private_key(public_exponent=65537, key_size=2048)
        with client() as c, patch("backend.auth.issue_session") as issue:
            for bad in ("", "0", "0123", "+123", "-123", "123 ", "1.0", "1e2", "１２３",
                        str(2**63), "1"*100, True, 123.0, ["123"]):
                with self.subTest(bad=bad):
                    result = signed_login(c, key, id=bad, sub="123")
                    self.assertEqual(result.headers["location"], "/?login=failed")
            other = rsa.generate_private_key(public_exponent=65537, key_size=2048)
            bad = signed_login(c, other, verification_key=key.public_key(), id="23001")
            self.assertEqual(bad.headers["location"], "/?login=failed")
            issue.assert_not_called()
            result = signed_login(c, key, id="23001", sub="91234")
            self.assertEqual(result.headers["location"], "/?login=ok")
            self.assertEqual(issue.call_args.args[2], (23001, "Alice"))
        with self.assertRaises(ValueError):
            telegram.identity({"id": "23001"})

    def test_disabled_without_credentials(self):
        with patch.dict(os.environ, TELEGRAM_BOT_TOKEN=""), client() as c:
            self.assertFalse(c.get(AUTH+"session").json()["enabled"])
            self.assertEqual(c.post(TG+"start").status_code, 503)
