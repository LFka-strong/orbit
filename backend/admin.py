"""Read-only trading desk. The server verifies the actor on every request."""
from contextlib import contextmanager
from typing import Literal
from uuid import UUID

from fastapi import APIRouter, HTTPException, Path, Query, Request
from fastapi.responses import JSONResponse

from . import telegram
from .auth import HEADERS, current
from .db import connect

router = APIRouter(prefix="/api/trading/admin")
PAGE_SIZE = 25
PAGE = Query(default=1, ge=1, le=80_000_000)


@contextmanager
def authorized(request):
    ticket = current(request)
    if not ticket or not telegram.settings():
        raise HTTPException(401, "login required", headers=HEADERS)
    with connect() as db:
        db.execute("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ, READ ONLY")
        uid, allowed = db.execute(
            "SELECT peak.session_user(%s),peak.can_inspect(%s)", (ticket, ticket)
        ).fetchone()
        if not uid:
            raise HTTPException(401, "login required", headers=HEADERS)
        if not allowed:
            raise HTTPException(403, "access denied", headers=HEADERS)
        yield db, ticket


def number(value):
    return None if value is None else format(value, "f")


def person(row):
    tg, name, created, accounts, positions, trades, net, _ = row
    return dict(telegramId=str(tg), name=name, registered=created.isoformat(), accounts=accounts,
                positions=positions, trades=trades, net=number(net))


def activity(row):
    account, pair, side, qty, entry, exit_price, opened, closed, net, first, price, _ = row
    return dict(accountId=str(account), pair=pair, side=side, quantity=number(qty), entry=number(entry),
                exit=number(exit_price), opened=opened.isoformat(), closed=closed.isoformat() if closed else None,
                seconds=int((closed-opened).total_seconds()) if closed else None, net=number(net),
                initialQty=number(first), initialEntry=number(price),
                initialValue=number(first*price) if first is not None and price is not None else None)


def result(rows, page, mapper, **extra):
    return JSONResponse(dict(items=[mapper(row) for row in rows], page=page, pageSize=PAGE_SIZE,
                             total=rows[0][-1] if rows else 0, **extra), headers=HEADERS)


@router.get("/users")
def users(request: Request, q: str = Query("", max_length=80), page: int = PAGE):
    with authorized(request) as (db, ticket):
        if "\x00" in q:
            raise HTTPException(422, "invalid query", headers=HEADERS)
        rows = db.execute("SELECT * FROM peak.admin_people(%s,%s,NULL,%s::integer)",
                          (ticket, q.strip().lower(), (page-1)*PAGE_SIZE)).fetchall()
        return result(rows, page, person)


@router.get("/users/{telegram_id}/trades")
def trades(request: Request, telegram_id: int = Path(ge=1, le=2**63-1),
           state: Literal["closed", "open"] = "closed", account: UUID | None = None,
           pair: str = Query("", pattern="^[A-Z0-9]{0,32}$"), page: int = PAGE):
    with authorized(request) as (db, ticket):
        target = db.execute("SELECT * FROM peak.admin_people(%s,'',%s,0)",
                            (ticket, telegram_id)).fetchone()
        if not target:
            raise HTTPException(404, "profile not found", headers=HEADERS)
        accounts = [dict(id=str(aid), plan=plan, size=number(size), demo=demo, created=at.isoformat())
                    for aid, plan, size, demo, at in db.execute(
                        "SELECT * FROM peak.admin_accounts(%s,%s)", (ticket, telegram_id))]
        rows = db.execute("SELECT * FROM peak.admin_activity(%s,%s,%s,%s,%s,%s::integer)",
                          (ticket, telegram_id, state == "open", account, pair, (page-1)*PAGE_SIZE)).fetchall()
        return result(rows, page, activity, profile=person(target), accounts=accounts)
