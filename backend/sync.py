"""Account-scoped, versioned snapshots shared by the website and Mini App."""
import asyncio
import json
import logging
from threading import Lock
from time import monotonic
from typing import Annotated, Literal
from uuid import UUID

import psycopg
from fastapi import APIRouter, HTTPException, Request, WebSocket, WebSocketDisconnect
from psycopg.types.json import Jsonb
from pydantic import BaseModel, ConfigDict, Field, model_validator
from starlette.concurrency import run_in_threadpool

from . import telegram
from .auth import check_origin, current
from .db import connect
from .trading import account_db, require_admission

router = APIRouter(prefix="/api/sync")
logger = logging.getLogger(__name__)


# The pilot runs one API worker. Track verified connections, not unexpired login cookies.
_presence = {}
_presence_lock = Lock()


def online_count():
    with _presence_lock:
        cutoff = monotonic() - 15
        return len({tg for tg, seen in _presence.values() if seen >= cutoff})


def millis(t):
    return round(t.timestamp() * 1000)


def snapshot(ticket, previous=None):
    """Use one MVCC snapshot. Only the server chooses the history cursor."""
    with connect() as db:
        db.execute("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ, READ ONLY")
        uid, role = db.execute("SELECT peak.session_user(%s),peak.admin_role(%s)", (ticket, ticket)).fetchone()
        if not uid:
            return None
        db.execute("SELECT set_config('peak.user_id', %s, true)", (str(uid),))
        version, history = db.execute("SELECT revision,history_revision FROM peak.sync_versions").fetchone()
        if previous and previous["version"] == version:
            return {"version": version, "adminRole": role}
        tg, name, wallet, prefs, chart, revision = db.execute("""
            SELECT telegram_id, display_name, balance, preferences, chart, revision
            FROM peak.users JOIN peak.wallets USING(user_id) JOIN peak.user_settings USING(user_id)
        """).fetchone()
        full = not previous or previous["history"] != history
        accounts, clocks = [], {}
        for (a,) in db.execute("SELECT progress FROM peak.accounts ORDER BY created_at,account_id"):
            aid = a["id"]
            clocks[aid] = a["clock"]
            since = None if full else previous["clocks"].get(aid)
            if since is None:
                a["hist"] = [row[0] for row in db.execute("""
                    SELECT details FROM peak.trades WHERE account_id=%s ORDER BY closed_at DESC,id LIMIT 1000
                """, (aid,))]
                a["balanceLog"] = [[millis(t), float(v)] for t, v in db.execute("""
                    SELECT recorded_at,balance FROM peak.balance_history WHERE account_id=%s
                    ORDER BY seq DESC LIMIT 4096
                """, (aid,))][::-1]
            else:
                del a["hist"], a["balanceLog"]
            points = db.execute("""
                SELECT recorded_at,equity,kind FROM peak.equity_history WHERE account_id=%s
                AND recorded_at >= to_timestamp(%s / 1000.0) ORDER BY recorded_at DESC LIMIT 16000
            """, (aid, since or 0))
            a["curve"] = [[millis(t), float(v)-a["size"], *([] if k=="live" else [k])]
                          for t, v, k in points][::-1]
            accounts.append(a)
        notes = [dict(id=str(n), t=millis(t), text=text, kind=k, read=read) for n,t,text,k,read in db.execute("""
            SELECT id,created_at,message,kind,read_at IS NOT NULL FROM peak.notifications
            ORDER BY created_at DESC,id LIMIT 60
        """)]
        certs = [dict(accountId=str(a),t=millis(t),title=title,sum=float(v) if v is not None else None)
                 for a,t,title,v in db.execute("""
            SELECT account_id,issued_at,title,amount FROM peak.certificates ORDER BY issued_at DESC,id
        """)]
        payouts = [dict(accountId=str(a),t=millis(t),sum=float(v)) for a,t,v in db.execute("""
            SELECT account_id,created_at,amount FROM peak.payouts JOIN peak.transactions USING(user_id,operation_id)
            ORDER BY created_at DESC,operation_id
        """)]
        data = dict(version=version, adminRole=role, history=history, clocks=clocks, telegramId=str(tg),
                    base=None if full else previous["version"], accounts=accounts, wallet=float(wallet),
                    name=prefs.get("name") or name, notes=notes, certs=certs, payouts=payouts,
                    settingsVersion=revision, preferences=prefs)
        if not previous or previous["settingsVersion"] != revision:
            data["chart"] = chart
        return data


@router.websocket("/live")
async def live(ws: WebSocket):
    config = telegram.settings()
    ticket = current(ws)
    if not config or not ticket or ws.headers.get("origin") != config.origin:
        await ws.close(code=1008)
        return
    await ws.accept()
    previous = None
    idle = 0
    try:
        while True:
            frame = await run_in_threadpool(snapshot, ticket, previous)
            if frame is None:
                await ws.close(code=4401)
                return
            if "accounts" in frame:
                previous = {k: frame[k] for k in ("version","history","clocks","settingsVersion","telegramId","adminRole")}
                await ws.send_json(frame)
                idle = 0
            elif frame["adminRole"] != previous["adminRole"]:
                # Role changes matter even when the trader's data has not changed.
                previous["adminRole"] = frame["adminRole"]
                await ws.send_json({"ping": True, "adminRole": frame["adminRole"]})
                idle = 0
            else:
                idle += 1
                if idle >= 10:
                    await ws.send_json({"ping": True})
                    idle = 0
            with _presence_lock:
                _presence[id(ws)] = (previous["telegramId"], monotonic())
            try:
                # The channel is read-only. Revalidate revoked/expired sessions even when idle.
                event = await asyncio.wait_for(ws.receive(), timeout=1)
                if event["type"] != "websocket.disconnect":
                    await ws.close(code=1008)
                return
            except asyncio.TimeoutError:
                continue
    except WebSocketDisconnect:
        return
    except psycopg.Error as error:
        logger.warning("Profile unavailable (%s)", type(error).__name__)
        await ws.close(code=1011)
    finally:
        with _presence_lock:
            _presence.pop(id(ws), None)


Color = Annotated[str, Field(pattern=r"^#[0-9a-fA-F]{6}$")]
Symbol = Annotated[str, Field(pattern=r"^[A-Z]{2,10}USDT$")]


class Preference(BaseModel):
    model_config = ConfigDict(extra="forbid", allow_inf_nan=False, strict=True)


class Indicator(Preference):
    id: str
    type: Literal["ema", "sma", "bb", "vwap", "vol", "rsi", "macd", "atr", "srsi"]
    on: bool = True
    p: dict[str, Annotated[float, Field(ge=0, le=500)] | Literal["auto", "day", "week", "month", "year"]]
    c: list[Color] = Field(default_factory=list, max_length=4)
    w: list[Literal[0, 1, 2, 3, 4]] = Field(default_factory=list, max_length=4)


class Point(Preference):
    t: float
    p: float


class Drawing(Preference):
    id: str
    type: Literal["h", "v", "trend", "ray", "rect", "fib", "measure", "text", "long", "short"]
    color: Color
    w: int = Field(ge=1, le=4)
    risk: float = 100
    text: str = ""
    p: list[Point] = Field(min_length=1, max_length=3)

    @model_validator(mode="after")
    def check_points(self):
        required = 3 if self.type in ("long", "short") else 1 if self.type in ("h", "v", "text") else 2
        if len(self.p) != required:
            raise ValueError("invalid point count")
        return self


class Chart(Preference):
    v: Literal[1]
    frame: Literal["1", "3", "5", "15", "30", "60", "120", "240", "D", "W"] = "1"
    tools: bool = True
    log: bool = False
    height: int = 0
    inds: list[Indicator] = Field(max_length=20)
    draw: dict[Symbol, list[Drawing]]


class Settings(Preference):
    revision: int = Field(ge=0)
    name: str = Field(max_length=30)
    pair: Symbol
    chart: Chart


@router.put("/settings")
def save_settings(request: Request, data: Settings):
    check_origin(request)
    chart = data.chart.model_dump(exclude_unset=True)
    if len(json.dumps(chart)) > 1_000_000:
        raise HTTPException(422, "invalid chart")
    with account_db(request) as (db, uid):
        require_admission(db)
        row = db.execute("""
            UPDATE peak.user_settings SET preferences=%s, chart=%s, updated_at=now(), revision=revision+1
            WHERE user_id=%s AND revision=%s RETURNING revision
        """, (Jsonb({"name": data.name.strip(), "pair": data.pair}), Jsonb(chart), uid, data.revision)).fetchone()
        if not row:
            raise HTTPException(409, "refresh profile")
        return {"revision": row[0]}


class ReadNotes(BaseModel):
    ids: list[UUID] = Field(max_length=60)


@router.post("/read")
def read_notes(request: Request, data: ReadNotes):
    check_origin(request)
    with account_db(request) as (db, uid):
        require_admission(db)
        db.execute("""UPDATE peak.notifications SET read_at=now()
                      WHERE user_id=%s AND id=ANY(%s) AND read_at IS NULL""", (uid, data.ids))
    return {"ok": True}
