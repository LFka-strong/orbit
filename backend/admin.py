"""Read-only trading desk. The server verifies the actor on every request."""
from contextlib import contextmanager
from datetime import datetime, timedelta
from decimal import Decimal
from typing import Literal
from uuid import UUID
from zoneinfo import ZoneInfo

from fastapi import APIRouter, HTTPException, Path, Query, Request
from fastapi.responses import JSONResponse

from . import telegram
from .auth import HEADERS, current
from .db import connect
from .sync import online_count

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


MSK = ZoneInfo("Europe/Moscow")


def dashboard_window(now, period, offset):
    """Calendar boundaries in Moscow. The current bucket stops at the snapshot."""
    midnight = now.astimezone(MSK).replace(hour=0, minute=0, second=0, microsecond=0)
    if period == "month":
        def first(back):
            year, month = divmod(midnight.year * 12 + midnight.month - 1 - back, 12)
            return midnight.replace(year=year, month=month+1, day=1)
        start, end = first(offset), first(offset-1)
    else:
        span = timedelta(days=7 if period == "week" else 1)
        if period == "week":
            midnight -= timedelta(days=midnight.weekday())
        start = midnight - span * offset
        end = start + span
    return start, end if offset else now.astimezone(MSK)


@router.get("/dashboard")
def dashboard(request: Request, period: Literal["day", "week", "month"] = "day",
              offset: int = Query(0, ge=0, le=120)):
    with authorized(request) as (db, ticket):
        updated, = db.execute("SELECT now()").fetchone()
        start, end = dashboard_window(updated, period, offset)
        report, = db.execute("SELECT peak.admin_dashboard(%s,%s,%s,%s)",
                             (ticket, start, end, period == "day")).fetchone()
        if report is None:
            raise HTTPException(403, "access denied", headers=HEADERS)
        step = timedelta(hours=1) if period == "day" else timedelta(days=1)
        buckets = report.pop("buckets") or {}
        points = []
        cursor = start
        while cursor < end:
            values = buckets.get(str(len(points)), dict(closures=0, net="0", registrations=0))
            points.append(dict(at=cursor.isoformat(), **values))
            cursor += step
        net = sum((Decimal(p["net"]) for p in points), Decimal(0))
        report.update(online=online_count(), updated=updated.isoformat(), start=start.isoformat(),
                      end=end.isoformat(), points=points, net=number(net),
                      closures=sum(p["closures"] for p in points),
                      registrations=sum(p["registrations"] for p in points))
        return JSONResponse(report, headers=HEADERS)


@router.get("/positions")
def positions(request: Request):
    with authorized(request) as (db, ticket):
        report, = db.execute("SELECT peak.admin_positions(%s)", (ticket,)).fetchone()
        if report is None:
            raise HTTPException(403, "access denied", headers=HEADERS)
        return JSONResponse(report, headers=HEADERS)


@router.get("/users")
def users(request: Request, q: str = Query("", max_length=80), page: int = PAGE):
    with authorized(request) as (db, ticket):
        if "\x00" in q:
            raise HTTPException(422, "invalid query", headers=HEADERS)
        rows = db.execute("SELECT * FROM peak.admin_people(%s,%s,NULL,%s::integer)",
                          (ticket, q.strip().lower(), (page-1)*PAGE_SIZE)).fetchall()
        return result(rows, page, person)


def account_window(updated, account, period):
    now = updated.astimezone(MSK)
    start = datetime.fromisoformat(account["created"]).astimezone(MSK)
    end = now
    if account["closed"] is not None:
        end = min(end, datetime.fromtimestamp(account["closed"]/1000, MSK))
    if period == "1h":
        start = max(start, now.replace(minute=0, second=0, microsecond=0))
    elif period != "all":
        start = max(start, dashboard_window(now, "week" if period == "1w" else "day", 0)[0])
    return start, end


@router.get("/users/{telegram_id}")
def user_card(request: Request, telegram_id: int = Path(ge=1, le=2**63-1),
              account: UUID | None = None, period: Literal["1h", "1d", "1w", "all"] = "all",
              page: int = PAGE, section: Literal["accounts", "wallet"] = "accounts"):
    with authorized(request) as (db, ticket):
        target = db.execute("SELECT * FROM peak.admin_people(%s,'',%s,0)",
                            (ticket, telegram_id)).fetchone()
        if not target:
            raise HTTPException(404, "profile not found", headers=HEADERS)
        card, updated = db.execute("SELECT peak.admin_profile(%s,%s,%s::integer),now()",
                                   (ticket, telegram_id, (page-1)*PAGE_SIZE)).fetchone()
        accounts = card["accounts"]
        selected = next((a for a in accounts if account is None or a["id"] == str(account)), None)
        if account and not selected:
            raise HTTPException(404, "account not found", headers=HEADERS)
        performance = None
        if selected and section == "accounts":
            start, end = account_window(updated, selected, period)
            performance, = db.execute("SELECT peak.admin_performance(%s,%s,%s,%s,%s)",
                                      (ticket, telegram_id, UUID(selected["id"]), start, end)).fetchone()
            performance.update(accountId=selected["id"], start=start.isoformat(), end=end.isoformat())
        card.update(profile=person(target), page=page, pageSize=PAGE_SIZE, performance=performance)
        return JSONResponse(card, headers=HEADERS)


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
