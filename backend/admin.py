"""Administrative desk. The server verifies the actor on every request."""
from contextlib import contextmanager
from datetime import date, datetime, time, timedelta
from decimal import Decimal
from typing import Annotated, Literal
from uuid import UUID
from zoneinfo import ZoneInfo

from fastapi import APIRouter, HTTPException, Path, Query, Request
from fastapi.responses import JSONResponse
from psycopg.types.json import Jsonb
from pydantic import BaseModel, ConfigDict, Field

from . import telegram
from .auth import HEADERS, check_origin, current
from .db import connect
from .sync import online_count
from .telemetry import sampler

router = APIRouter(prefix="/api/trading/admin")
PAGE_SIZE = 25
PAGE = Query(default=1, ge=1, le=80_000_000)


@contextmanager
def authorized(request, roles=("owner", "admin")):
    ticket = current(request)
    if not ticket or not telegram.settings():
        raise HTTPException(401, "login required", headers=HEADERS)
    with connect() as db:
        db.execute("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ, READ ONLY")
        uid, role = db.execute(
            "SELECT peak.session_user(%s),peak.admin_role(%s)", (ticket, ticket)
        ).fetchone()
        if not uid:
            raise HTTPException(401, "login required", headers=HEADERS)
        if role not in roles:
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


STAFF = {"owner", "admin", "support"}
OWNER = {"owner"}
TG_MAX = 2**63 - 1
Role = Literal["none", "support", "admin", "owner"]


class RoleEdit(BaseModel):
    model_config = ConfigDict(extra="forbid")
    expected: Role
    role: Role
    reason: Literal["duties", "temporary", "review", "departure", "security"]


@router.get("/support/{telegram_id}")
def support(request: Request, telegram_id: int = Path(ge=1, le=TG_MAX)):
    with authorized(request, STAFF) as (db, ticket):
        record, = db.execute("SELECT peak.support_case(%s,%s)", (ticket, telegram_id)).fetchone()
        if not record:
            raise HTTPException(404, "profile not found", headers=HEADERS)
        return JSONResponse(record, headers=HEADERS)


@router.get("/roles")
def roles(request: Request, target: int | None = Query(None, ge=1, le=TG_MAX)):
    with authorized(request, OWNER) as (db, ticket):
        items, = db.execute("SELECT peak.staff(%s,%s)", (ticket, target)).fetchone()
        return JSONResponse({"items": items or []}, headers=HEADERS)


def write_identity(request):
    check_origin(request)
    ticket = current(request)
    if not ticket:
        raise HTTPException(401, "login required", headers=HEADERS)
    actor = request.headers.get("x-peak-profile", "")
    if not (actor.isascii() and actor.isdecimal() and len(actor) <= 19 and 0 < int(actor) <= TG_MAX):
        raise HTTPException(403, "profile required", headers=HEADERS)
    return ticket, int(actor)


class Operation(BaseModel):
    model_config = ConfigDict(extra="forbid")
    request_id: UUID
    reason: Literal["security", "request", "rules", "correction", "compensation", "promotion", "testing"]


class AccessChange(Operation):
    action: Literal["block", "unblock", "logout"]


class Gift(Operation):
    action: Literal["gift"]
    plan: Literal["base", "fast", "turbo"]
    size: int = Field(strict=True, gt=0, le=200000)


class ResetStage(Operation):
    action: Literal["reset"]
    account: UUID
    stage: int = Field(strict=True, ge=0, le=2)
    expectedStage: int = Field(strict=True, ge=0, le=2)
    expectedStatus: Literal["active", "failed", "closed"]


class Adjustment(Operation):
    action: Literal["adjust"]
    # Decimal strings only. Do not round a JS float before checking the confirmed balance.
    amount: str = Field(pattern=r"^-?[0-9]{1,9}(\.[0-9]{1,8})?$")
    expectedBalance: str = Field(pattern=r"^[0-9]{1,20}(\.[0-9]{1,8})?$")


Management = Annotated[AccessChange | Gift | ResetStage | Adjustment, Field(discriminator="action")]


@router.post("/users/{telegram_id}/operations")
def manage(request: Request, command: Management, telegram_id: int = Path(ge=1, le=TG_MAX)):
    ticket, actor = write_identity(request)
    args = command.model_dump(mode="json", exclude={"action", "request_id", "reason"})
    with connect() as db:
        reply, = db.execute("SELECT peak.manage_profile(%s,%s,%s,%s,%s,%s,%s)",
                            (ticket, actor, telegram_id, command.request_id, command.action,
                             command.reason, Jsonb(args))).fetchone()
    status = {"ok": 200, "expired": 401, "denied": 403, "missing": 404, "invalid": 422}
    return JSONResponse(reply, status_code=status.get(reply["outcome"], 409), headers=HEADERS)


@router.post("/roles/{telegram_id}")
def change_role(request: Request, edit: RoleEdit, telegram_id: int = Path(ge=1, le=TG_MAX)):
    ticket, actor = write_identity(request)
    # The DB resolves the actor from the cookie and checks ownership under the edit lock.
    # Return errors after committing so rejected changes also appear in the audit log.
    with connect() as db:
        outcome, = db.execute("SELECT peak.change_role(%s,%s,%s,%s,%s,%s)",
                              (ticket, actor, telegram_id, edit.expected, edit.role, edit.reason)).fetchone()
    status = {"ok": 200, "expired": 401, "denied": 403, "missing": 404,
              "last_owner": 409, "self": 409, "conflict": 409, "invalid": 422}
    return JSONResponse({"outcome": outcome}, status_code=status[outcome], headers=HEADERS)


@router.get("/audit")
def audit(request: Request, actor: int | None = Query(None, ge=1, le=TG_MAX),
          target: int | None = Query(None, ge=1, le=TG_MAX),
          action: Literal["migration", "bootstrap", "grant", "change", "revoke",
                          "block", "unblock", "logout", "gift", "reset", "adjust", "review",
                          "payout_approve", "payout_reject", "payout_credit"] | None = None,
          start: date | None = None, end: date | None = None, page: int = PAGE):
    with authorized(request, OWNER) as (db, ticket):
        if (start and end and start > end) or end == date.max:
            raise HTTPException(422, "invalid period", headers=HEADERS)
        since = datetime.combine(start, time.min, MSK) if start else None
        until = datetime.combine(end + timedelta(days=1), time.min, MSK) if end else None
        log, = db.execute("SELECT peak.audit_log(%s,%s,%s,%s,%s,%s,%s::integer)",
                          (ticket, actor, target, action, since, until, (page-1)*PAGE_SIZE)).fetchone()
        return JSONResponse(dict(log, page=page, pageSize=PAGE_SIZE), headers=HEADERS)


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


@router.get("/system")
def system_status(request: Request):
    with authorized(request) as (db, ticket):
        report, = db.execute("SELECT peak.system_status(%s)", (ticket,)).fetchone()
        if report is None:
            raise HTTPException(503, "no measurements", headers=HEADERS)
    # No cached measurements are served without fresh session and role checks.
    report.update(sampler.sample())
    return JSONResponse(report, headers=HEADERS)


class PayoutDecision(BaseModel):
    model_config = ConfigDict(extra="forbid")
    expected: Literal["pending", "approved"]
    action: Literal["approve", "reject", "credit"]
    reason: str | None = Field(default=None, max_length=300)


@router.get("/finance")
def finance(request: Request, source: Literal["pilot", "confirmed"] = "pilot",
            section: Literal["purchase", "payout"] = "payout",
            target: int | None = Query(None, ge=1, le=TG_MAX),
            state: Literal["pending", "approved", "queued", "paid", "rejected", "stale"] | None = None,
            start: date | None = None, end: date | None = None, page: int = PAGE):
    with authorized(request, OWNER) as (db, ticket):
        end = end or datetime.now(MSK).date()
        if end == date.max or end.toordinal() < 30:
            raise HTTPException(422, "invalid period", headers=HEADERS)
        start = start or end - timedelta(days=29)
        if not 0 <= (end-start).days < 366:
            raise HTTPException(422, "invalid period", headers=HEADERS)
        since = datetime.combine(start, time.min, MSK)
        until = datetime.combine(end + timedelta(days=1), time.min, MSK)
        report, = db.execute("SELECT peak.finance_report(%s,%s,%s,%s,%s,%s,%s,%s::integer)",
                             (ticket, source, section, since, until, target, state, (page-1)*PAGE_SIZE)).fetchone()
        return JSONResponse(dict(report, page=page, pageSize=PAGE_SIZE, source=source,
                                 start=start.isoformat(), end=end.isoformat()), headers=HEADERS)


@router.get("/finance/payouts/{item}")
def payout_card(request: Request, item: UUID):
    with authorized(request, OWNER) as (db, ticket):
        record, = db.execute("SELECT peak.payout_card(%s,%s)", (ticket, item)).fetchone()
        if not record:
            raise HTTPException(404, "payout not found", headers=HEADERS)
        return JSONResponse(record, headers=HEADERS)


@router.post("/finance/payouts/{item}")
def payout_decision(request: Request, item: UUID, edit: PayoutDecision):
    ticket, actor = write_identity(request)
    reason = edit.reason.strip() if edit.reason is not None else None
    if (edit.action == "reject" and not reason) or (edit.action != "reject" and reason is not None) or (
            reason and "\x00" in reason):
        raise HTTPException(422, "invalid reason", headers=HEADERS)
    with connect() as db:
        outcome, = db.execute("SELECT peak.finance_decide(%s,%s,%s,%s,%s,%s)",
                              (ticket, actor, item, edit.action, reason, edit.expected)).fetchone()
    status = {"ok": 200, "expired": 401, "denied": 403, "invalid": 422, "missing": 404, "conflict": 409}
    return JSONResponse({"outcome": outcome}, status_code=status[outcome], headers=HEADERS)


ReviewState = Literal["checking", "dismissed", "confirmed"]


class Decision(BaseModel):
    model_config = ConfigDict(extra="forbid")
    state: ReviewState
    revision: int = Field(strict=True, ge=0, le=2**31-1)
    comment: str = Field(min_length=1, max_length=500)


@router.get("/reviews")
def reviews(request: Request, state: Literal["new"] | ReviewState | None = None,
            kind: Literal["match", "opposite", "short", "copy"] | None = None, page: int = PAGE):
    with authorized(request) as (db, ticket):
        report, = db.execute("SELECT peak.review_list(%s,%s,%s,%s::integer)",
                             (ticket, state, kind, (page-1)*PAGE_SIZE)).fetchone()
        return JSONResponse(dict(report, page=page, pageSize=PAGE_SIZE), headers=HEADERS)


@router.get("/reviews/{item}")
def review(request: Request, item: int = Path(ge=1, le=TG_MAX)):
    with authorized(request) as (db, ticket):
        record, = db.execute("SELECT peak.review_card(%s,%s)", (ticket, item)).fetchone()
        if not record:
            raise HTTPException(404, "signal not found", headers=HEADERS)
        return JSONResponse(record, headers=HEADERS)


@router.post("/reviews/{item}")
def decide(request: Request, edit: Decision, item: int = Path(ge=1, le=TG_MAX)):
    ticket, actor = write_identity(request)
    note = edit.comment.strip()
    if not note or "\x00" in note:
        raise HTTPException(422, "invalid comment", headers=HEADERS)
    with connect() as db:
        outcome, = db.execute("SELECT peak.decide_review(%s,%s,%s,%s::integer,%s,%s)",
                              (ticket, actor, item, edit.revision, edit.state, note)).fetchone()
    status = {"ok": 200, "expired": 401, "denied": 403, "missing": 404, "conflict": 409, "invalid": 422}
    return JSONResponse({"outcome": outcome}, status_code=status[outcome], headers=HEADERS)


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
        control, = db.execute("SELECT peak.management_info(%s,%s)", (ticket, telegram_id)).fetchone()
        accounts = card["accounts"]
        if control and "accounts" in control:
            card["management"] = control
        for item in accounts:
            meta = control.get("accounts", {}).get(item["id"], {})
            origin = meta.get("origin") or control.get("origins", {}).get(item["id"])
            if origin:
                item["origin"] = origin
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
           pair: str = Query("", pattern="^[A-Z0-9]{0,32}$"), page: int = PAGE,
           source: int | None = Query(None, ge=1, le=TG_MAX)):
    with authorized(request) as (db, ticket):
        target = db.execute("SELECT * FROM peak.admin_people(%s,'',%s,0)",
                            (ticket, telegram_id)).fetchone()
        if not target:
            raise HTTPException(404, "profile not found", headers=HEADERS)
        if source is not None:
            if account or pair or state != "closed":
                raise HTTPException(422, "incompatible journal filters", headers=HEADERS)
            rows = db.execute("SELECT * FROM peak.review_journal(%s,%s,%s,%s::integer)",
                              (ticket, telegram_id, source, (page-1)*PAGE_SIZE)).fetchall()
            return result(rows, page, activity, profile=person(target))
        accounts = [dict(id=str(aid), plan=plan, size=number(size), demo=demo, created=at.isoformat())
                    for aid, plan, size, demo, at in db.execute(
                        "SELECT * FROM peak.admin_accounts(%s,%s)", (ticket, telegram_id))]
        rows = db.execute("SELECT * FROM peak.admin_activity(%s,%s,%s,%s,%s,%s::integer)",
                          (ticket, telegram_id, state == "open", account, pair, (page-1)*PAGE_SIZE)).fetchall()
        return result(rows, page, activity, profile=person(target), accounts=accounts)
