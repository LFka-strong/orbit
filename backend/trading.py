"""Authenticated virtual trading commands. Clients never supply execution prices or balances."""
from contextlib import contextmanager
from typing import Annotated, Literal, Union
from uuid import UUID

from fastapi import APIRouter, HTTPException, Request, Response
from psycopg.types.json import Jsonb
from pydantic import BaseModel, ConfigDict, Field

from .auth import check_origin, current
from .db import connect

router = APIRouter(prefix="/api/trading")
Positive = Annotated[float, Field(gt=0, le=1e10, allow_inf_nan=False)]
Level = Annotated[float, Field(ge=0, le=1e10, allow_inf_nan=False)]


class Command(BaseModel):
    model_config = ConfigDict(extra="forbid")
    request_id: UUID


class Create(Command):
    action: Literal["create"]
    plan: Literal["base", "fast", "turbo"]
    size: int = Field(strict=True, gt=0, le=200000)
    shield: bool = Field(False, strict=True)
    boost: bool = Field(False, strict=True)


class FreeAccount(Command):
    action: Literal["demo", "join_tour"]


class AccountCommand(Command):
    account_id: UUID


class Order(AccountCommand):
    action: Literal["order"]
    sym: Literal["BTCUSDT", "ETHUSDT", "SOLUSDT", "ZECUSDT", "TRXUSDT",
                 "XRPUSDT", "BNBUSDT", "DOGEUSDT", "ADAUSDT", "LINKUSDT"]
    type: Literal["market", "limit", "stop"]
    side: Literal[-1, 1]
    margin: Positive
    lev: int = Field(strict=True, ge=1, le=5)
    price: Positive | None = None
    tp: Level = 0
    sl: Level = 0
    tpPct: Level | None = None
    slPct: Level | None = None


class Close(AccountCommand):
    action: Literal["close"]
    position_id: UUID
    percent: int = Field(100, strict=True, gt=0, le=100)


class Levels(AccountCommand):
    action: Literal["levels"]
    position_id: UUID
    tp: Level
    sl: Level


class Cancel(AccountCommand):
    action: Literal["cancel"]
    order_id: UUID


class AccountAction(AccountCommand):
    action: Literal["close_all", "payout", "close_account"]


Payload = Annotated[Union[Create, FreeAccount, Order, Close, Levels, Cancel, AccountAction], Field(discriminator="action")]


@contextmanager
def account_db(request):
    with connect() as db:
        uid, = db.execute("SELECT peak.session_user(%s)", (current(request),)).fetchone()
        if not uid:
            raise HTTPException(401, "sign in required")
        db.execute("SELECT set_config('peak.user_id', %s, true)", (str(uid),))
        expected = request.headers.get("x-peak-profile")
        if expected is not None:
            actual, = db.execute("SELECT telegram_id FROM peak.users WHERE user_id=%s", (uid,)).fetchone()
            if str(actual) != expected:
                raise HTTPException(403, "profile changed")
        yield db, uid


def require_admission(db):
    allowed, = db.execute("SELECT peak.admitted(telegram_id) FROM peak.users").fetchone()
    if not allowed:
        raise HTTPException(423, "writes paused")


@router.post("/commands")
def submit(request: Request, response: Response, command: Payload):
    check_origin(request)
    response.headers["Cache-Control"] = "no-store"
    payload = command.model_dump(mode="json", exclude={"request_id"})
    with account_db(request) as (db, uid):
        if isinstance(command, AccountCommand):
            row = db.execute("SELECT 1 FROM peak.accounts WHERE user_id=%s AND account_id=%s",
                             (uid, command.account_id)).fetchone()
            if not row:
                raise HTTPException(404, "account not found")
        # A retry must still return a committed result during a pause or outage.
        previous = db.execute("""SELECT payload,result FROM peak.trade_commands
            WHERE user_id=%s AND request_id=%s""", (uid, command.request_id)).fetchone()
        if previous is None:
            require_admission(db)
            fresh, = db.execute("SELECT engine_ok AND quotes_ok FROM peak.runtime_health()").fetchone()
            if not fresh:
                raise HTTPException(503, "trading unavailable")
            db.execute("""INSERT INTO peak.trade_commands(user_id,request_id,payload) VALUES (%s,%s,%s)
                          ON CONFLICT (user_id,request_id) DO NOTHING""", (uid, command.request_id, Jsonb(payload)))
        original, result = previous or db.execute("""SELECT payload,result FROM peak.trade_commands
            WHERE user_id=%s AND request_id=%s""", (uid, command.request_id)).fetchone()
        if original != payload:
            raise HTTPException(409, "request_id already used")
        response.status_code = 200 if result else 202
        return {"request_id": command.request_id, "result": result}


@router.get("/commands/{request_id}")
def status(request: Request, response: Response, request_id: UUID):
    response.headers["Cache-Control"] = "no-store"
    with account_db(request) as (db, uid):
        row = db.execute("SELECT result FROM peak.trade_commands WHERE user_id=%s AND request_id=%s",
                         (uid, request_id)).fetchone()
        if row is None:
            raise HTTPException(404, "command not found")
        return {"request_id": request_id, "result": row[0]}


@router.get("/accounts")
def accounts(request: Request, response: Response):
    response.headers["Cache-Control"] = "no-store"
    with account_db(request) as (db, uid):
        rows = db.execute("SELECT progress FROM peak.accounts WHERE user_id=%s ORDER BY created_at",
                          (uid,)).fetchall()
        return [r[0] for r in rows]
