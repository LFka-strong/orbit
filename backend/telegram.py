"""Telegram identity checks. The OIDC subject is not the Mini App user ID."""
import base64
import hashlib
import hmac
import json
import os
import secrets
import time
from dataclasses import dataclass
from urllib.parse import parse_qsl, urlencode, urlsplit

import httpx
import jwt
from itsdangerous import URLSafeTimedSerializer

ISSUER = "https://oauth.telegram.org"
KEYS = jwt.PyJWKClient(ISSUER + "/.well-known/jwks.json", timeout=5)
MAX_AGE = 300


@dataclass(frozen=True)
class Settings:
    origin: str
    client_id: str
    secret: str
    bot_token: str

    @property
    def callback(self):
        return self.origin + "/api/auth/telegram/callback"

    @property
    def signer(self):
        return URLSafeTimedSerializer(self.secret, salt="peak-telegram-oidc-v1")


def settings():
    origin = os.getenv("PEAK_ORIGIN", "").rstrip("/")
    client = os.getenv("TELEGRAM_CLIENT_ID", "")
    secret = os.getenv("TELEGRAM_CLIENT_SECRET", "")
    token = os.getenv("TELEGRAM_BOT_TOKEN", "")
    url = urlsplit(origin)
    if (url.scheme != "https" or not url.hostname or url.username is not None
            or url.path or url.query or url.fragment or not client.isdecimal()
            or not secret or not token.startswith(client + ":") or not token.split(":", 1)[1]):
        return None
    return Settings(origin, client, secret, token)


def identity(user):
    if not isinstance(user, dict):
        raise ValueError("Missing Telegram user")
    uid = user.get("id")
    if type(uid) is not int or not 0 < uid < 2**63:
        raise ValueError("Invalid Telegram ID")
    name = user.get("name") or user.get("first_name") or ""
    if not isinstance(name, str) or "\0" in name:
        raise ValueError("Invalid display name")
    return uid, name.strip()[:100]


def verify_launch(raw, config):
    pairs = parse_qsl(raw, strict_parsing=True, keep_blank_values=True, max_num_fields=40, errors="strict")
    data = dict(pairs)
    if len(data) != len(pairs):
        raise ValueError("Duplicate launch field")
    supplied = data.pop("hash", "")
    message = "\n".join(f"{key}={value}" for key, value in sorted(data.items()))
    key = hmac.digest(b"WebAppData", config.bot_token.encode(), "sha256")
    proof = hmac.digest(key, message.encode(), "sha256")
    if not hmac.compare_digest(proof.hex(), supplied):
        raise ValueError("Invalid launch")
    if not 0 <= int(time.time()) - int(data.get("auth_date", "0")) <= MAX_AGE:
        raise ValueError("Expired launch")
    return identity(json.loads(data.get("user", "null"))), proof


def authorization(config):
    state, nonce, verifier = (secrets.token_urlsafe(32) for _ in range(3))
    challenge = base64.urlsafe_b64encode(hashlib.sha256(verifier.encode()).digest()).decode().rstrip("=")
    query = urlencode(dict(client_id=config.client_id, redirect_uri=config.callback,
                           response_type="code", scope="openid profile", state=state, nonce=nonce,
                           code_challenge_method="S256", code_challenge=challenge))
    return ISSUER + "/auth?" + query, config.signer.dumps([state, nonce, verifier])


def exchange(config, code, nonce, verifier):
    response = httpx.post(ISSUER + "/token", timeout=6, headers={"Accept-Encoding": "identity"},
                          auth=(config.client_id, config.secret),
                          data={"grant_type": "authorization_code", "code": code,
                                "client_id": config.client_id, "redirect_uri": config.callback,
                                "code_verifier": verifier})
    response.raise_for_status()
    payload = response.json()
    token = payload.get("id_token") if isinstance(payload, dict) else None
    if not isinstance(token, str) or jwt.get_unverified_header(token).get("alg") != "RS256":
        raise ValueError("Expected Telegram RS256 token")
    key = KEYS.get_signing_key_from_jwt(token)
    claims = jwt.decode(token, key.key, algorithms=["RS256"], issuer=ISSUER, audience=config.client_id,
                        options={"require": ["iss", "aud", "sub", "exp", "iat", "nonce", "id"],
                                 "strict_aud": True})
    if claims["nonce"] != nonce or not claims["sub"]:
        raise ValueError("Incorrect OIDC binding")
    # Only normalize a canonical decimal ID from the verified OIDC claims.
    # The OIDC subject is a different identifier and must never be used here.
    uid = claims["id"]
    if isinstance(uid, str) and 1 <= len(uid) <= 19 and uid.isascii() and uid.isdecimal() and uid[0] != "0":
        claims["id"] = int(uid)
    return identity(claims)
