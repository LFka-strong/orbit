"""Run ordered PostgreSQL migrations as the database owner, outside API startup."""
import hashlib
import os
from pathlib import Path

import psycopg

MIGRATIONS = sorted(Path(__file__).with_name("migrations").glob("[0-9][0-9][0-9]_*.sql"))


def manifest(files):
    return [(path.name, hashlib.sha256(path.read_bytes()).hexdigest()) for path in files]


def migrate(conn, files=MIGRATIONS):
    expected = manifest(files)
    with conn.transaction():
        conn.execute("SELECT pg_advisory_xact_lock(9156085)")
        conn.execute("""
            CREATE TABLE IF NOT EXISTS public.peak_migrations (
                name text PRIMARY KEY, digest text NOT NULL,
                applied_at timestamptz NOT NULL DEFAULT now()
            )
        """)
        conn.execute("GRANT SELECT ON public.peak_migrations TO peak_api")
        applied = conn.execute("SELECT name, digest FROM public.peak_migrations ORDER BY name").fetchall()
        if applied != expected[:len(applied)]:
            raise RuntimeError("Applied migrations differ from this release. Check the migration history.")
        for path, row in zip(files[len(applied):], expected[len(applied):]):
            conn.execute(path.read_text(encoding="utf-8"))
            conn.execute("INSERT INTO public.peak_migrations(name, digest) VALUES (%s, %s)", row)
            print("Applied", path.name)


if __name__ == "__main__":
    with psycopg.connect(os.environ["MIGRATION_DATABASE_URL"], connect_timeout=5) as db:
        migrate(db)
