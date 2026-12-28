import logging

import psycopg
from fastapi import FastAPI, HTTPException

from .auth import router
from .trading import router as trading_router
from .sync import router as sync_router
from .db import connect
from .migrate import MIGRATIONS, manifest

app = FastAPI(title="PeakFunded", docs_url=None, redoc_url=None, openapi_url=None)
app.include_router(router)
app.include_router(trading_router)
app.include_router(sync_router)
expected = manifest(MIGRATIONS)
logger = logging.getLogger(__name__)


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
