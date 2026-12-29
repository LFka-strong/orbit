"""Same-origin Telegram login. Only opaque random values go in session cookies."""
import hashlib
import hmac
import secrets

import httpx
import jwt
import psycopg
from fastapi import APIRouter, HTTPException, Request
from fastapi.responses import JSONResponse, RedirectResponse
from itsdangerous import BadData
from pydantic import BaseModel, ConfigDict, Field

from . import telegram
from .db import connect

router = APIRouter(prefix="/api/auth")
SESSION = "__Host-peak-session"
FLOW = "__Host-peak-login"
HEADERS = {"Cache-Control": "no-store", "Referrer-Policy": "no-referrer"}


def digest(raw):
    return hashlib.sha256(raw.encode()).digest() if raw else None


def current(request):
    return digest(request.cookies.get(SESSION))


def check_origin(request):
    config = telegram.settings()
    if not config:
        raise HTTPException(503, "not configured")
    if request.headers.get("origin") != config.origin:
        raise HTTPException(403, "invalid origin")
    return config


def profile(db, ticket):
    if not ticket:
        return None
    uid, = db.execute("SELECT peak.session_user(%s)", (ticket,)).fetchone()
    if uid is None:
        return None
    db.execute("SELECT set_config('peak.user_id', %s, true)", (str(uid),))
    tg, name, balance = db.execute("""
        SELECT telegram_id, display_name, balance FROM peak.users
        JOIN peak.wallets USING (user_id) WHERE user_id = %s
    """, (uid,)).fetchone()
    result = {"telegramId": str(tg), "name": name, "balance": str(balance)}
    role, = db.execute("SELECT peak.admin_role(%s)", (ticket,)).fetchone()
    if role:
        result.update(admin=True, adminRole=role)
    return result


def issue_session(request, response, user, proof=None):
    raw = secrets.token_urlsafe(32)
    previous = current(request)
    with connect() as db:
        if not db.execute("SELECT peak.admitted(%s)", (user[0],)).fetchone()[0]:
            raise HTTPException(423, "login paused")
        issued, = db.execute("SELECT peak.telegram_login(%s,%s,%s,%s,%s)",
                             (*user, digest(raw), previous, proof)).fetchone()
    if not issued:
        return
    response.set_cookie(SESSION, raw, max_age=7*86400, secure=True, httponly=True,
                        samesite="none" if proof else "lax")


@router.get("/session")
def session(request: Request):
    config = telegram.settings()
    ticket = current(request)
    user = None
    if config and ticket:
        with connect() as db:
            user = profile(db, ticket)
    return JSONResponse({"enabled": bool(config), "profile": user}, headers=HEADERS)


@router.post("/telegram/start")
def start(request: Request):
    config = check_origin(request)
    url, flow = telegram.authorization(config)
    result = RedirectResponse(url, status_code=303, headers=HEADERS)
    result.set_cookie(FLOW, flow, secure=True, httponly=True, samesite="lax", max_age=telegram.MAX_AGE)
    return result


def finish(status):
    response = RedirectResponse("/?login=" + status, status_code=303, headers=HEADERS)
    response.delete_cookie(FLOW, secure=True, httponly=True)
    return response


@router.get("/telegram/callback")
def callback(request: Request):
    config = telegram.settings()
    params = request.query_params
    if not config:
        return finish("failed")
    try:
        state, nonce, verifier = config.signer.loads(request.cookies.get(FLOW, ""), max_age=telegram.MAX_AGE)
        if not hmac.compare_digest(state, params.get("state", "")):
            return finish("failed")
        if params.get("error") == "access_denied":
            return finish("cancelled")
        if "error" in params or not params.get("code"):
            return finish("failed")
        user = telegram.exchange(config, params["code"], nonce, verifier)
    except (BadData, ValueError, TypeError, jwt.PyJWTError, httpx.HTTPError):
        return finish("failed")
    result = finish("ok")
    try:
        issue_session(request, result, user)
    except HTTPException as error:
        if error.status_code != 423:
            raise
        return finish("paused")
    return result


class Launch(BaseModel):
    model_config = ConfigDict(extra="forbid")
    initData: str = Field(min_length=1, max_length=16384)


@router.post("/telegram/mini")
def mini(request: Request, launch: Launch):
    config = check_origin(request)
    try:
        user, proof = telegram.verify_launch(launch.initData, config)
    except (ValueError, TypeError, RecursionError):
        raise HTTPException(401, "invalid or expired launch") from None
    result = JSONResponse({"ok": True}, headers=HEADERS)
    try:
        issue_session(request, result, user, proof)
    except psycopg.errors.UniqueViolation:
        raise HTTPException(401, "launch already used") from None
    return result


@router.post("/logout")
def logout(request: Request, everywhere: bool = False):
    check_origin(request)
    ticket = current(request)
    if ticket:
        with connect() as db:
            db.execute("SELECT peak.logout(%s,%s)", (ticket, everywhere))
    result = JSONResponse({"ok": True}, headers=HEADERS)
    result.delete_cookie(SESSION, secure=True, httponly=True, samesite="none")
    result.delete_cookie(FLOW, secure=True, httponly=True)
    return result
