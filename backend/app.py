import logging
import time

import psycopg
from fastapi import BackgroundTasks, FastAPI, HTTPException
from fastapi.responses import JSONResponse

from .admin import router as admin_router
from .auth import router
from .trading import router as trading_router
from .sync import router as sync_router
from .db import connect
from .telemetry import sampler
from .migrate import MIGRATIONS, manifest

app = FastAPI(title="PeakFunded", docs_url=None, redoc_url=None, openapi_url=None)
app.include_router(router)
app.include_router(admin_router)
app.include_router(trading_router)
app.include_router(sync_router)
expected = manifest(MIGRATIONS)
logger = logging.getLogger(__name__)


@app.middleware("http")
async def observe(request, call_next):
    try:
        response = await call_next(request)
    except psycopg.Error as error:
        logger.error("Database unavailable (%s)", type(error).__name__)
        response = JSONResponse({"detail": "database unavailable"}, status_code=503,
                                headers={"Cache-Control": "no-store"})
    except Exception:
        sampler.last_failure = time.monotonic()
        raise
    if response.status_code >= 500 and request.url.path != "/internal/runtime":
        sampler.last_failure = time.monotonic()
    return response


def scan_reviews():
    """One bounded batch after the internal watchdog response. No work on public requests."""
    try:
        with connect() as db:
            db.execute("SET LOCAL statement_timeout = 1000")
            db.execute("SET LOCAL lock_timeout = 100")
            db.execute("SELECT peak.scan_reviews()")
    except psycopg.Error as error:
        # The transaction rolls back including the queue. Retry on the next tick.
        logger.warning("Trade review delayed (%s)", type(error).__name__)


@app.get("/internal/runtime")
def runtime(background: BackgroundTasks):
    sampler.sample(watchdog=True)
    with connect() as db:
        engine, quotes, queue, errors = db.execute("SELECT * FROM peak.runtime_health()").fetchone()
    if engine and queue:
        background.add_task(scan_reviews)
    flags = dict(engine=engine, quotes=quotes, queue=queue, transactions=not errors,
                 api=sampler.api_ok())
    ok = all(flags.values())
    if not ok:
        logger.warning("Runtime check failed: %s", [name for name, healthy in flags.items() if not healthy])
    return JSONResponse({"status": "ready" if ok else "degraded", **flags}, status_code=200 if ok else 503)


@app.get("/api/health")
def health():
    return {"status": "ok"}


@app.get("/api/ready")
def ready():
    try:
        with connect() as db:
            role_ok, = db.execute("""
                SELECT current_user = 'peak_api' AND NOT rolsuper AND NOT rolbypassrls
                       AND row_security_active('peak.wallets')
                FROM pg_roles WHERE rolname = current_user
            """).fetchone()
            version = db.execute("SELECT name, digest FROM public.peak_migrations ORDER BY name").fetchall()
    except (KeyError, psycopg.Error) as exc:
        logger.warning("Readiness failed (%s)", type(exc).__name__)
        raise HTTPException(503, "not ready") from None
    if not role_ok or not expected or version != expected:
        raise HTTPException(503, "not ready")
    return {"status": "ready"}
