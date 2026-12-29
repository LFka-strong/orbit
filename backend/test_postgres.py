"""Integration checks for a new disposable database only."""
import os
import unittest
from contextlib import contextmanager
from decimal import Decimal
from uuid import uuid4

import psycopg
from fastapi.testclient import TestClient

from .app import app
from .db import connect, user_transaction
from .migrate import MIGRATIONS, migrate


@contextmanager
def engine_transaction(uid):
    with psycopg.connect(os.environ["ENGINE_DATABASE_URL"]) as db:
        db.execute("SELECT set_config('peak.user_id',%s,true)", (str(uid),))
        yield db


class PostgresTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.owner = psycopg.connect(os.environ["MIGRATION_DATABASE_URL"], autocommit=True)
        cls.addClassCleanup(cls.owner.close)
        if cls.owner.info.dbname != "peak_ci":
            raise RuntimeError("Requires a disposable peak_ci database")
        with TestClient(app) as client:
            if client.get("/api/ready").status_code != 503:
                raise RuntimeError("Expected an empty database")
        migrate(cls.owner, MIGRATIONS[:1])
        cls.ids = []
        for tg in (10001, 10002):
            uid, = cls.owner.execute(
                "INSERT INTO peak.users(telegram_id) VALUES (%s) RETURNING user_id", (tg,)
            ).fetchone()
            cls.owner.execute("INSERT INTO peak.wallets(user_id) VALUES (%s)", (uid,))
            cls.ids.append(uid)
        migrate(cls.owner, [path for path in MIGRATIONS if path.name < "011_"])
        for uid in cls.ids:
            cls.owner.execute("INSERT INTO peak.admin_users(user_id) VALUES (%s)", (uid,))
        migrate(cls.owner)
        migrate(cls.owner)

    def test_upgrade_and_readiness(self):
        with TestClient(app) as client:
            self.assertEqual(client.get("/api/ready").status_code, 200)
        self.assertEqual(self.owner.execute("SELECT count(*) FROM peak.users").fetchone(), (2,))
        self.assertEqual(self.owner.execute("SELECT count(*) FROM public.peak_migrations").fetchone(),
                         (len(MIGRATIONS),))
        with self.assertRaises(RuntimeError):
            migrate(self.owner, MIGRATIONS[:1])

    def test_viewers_do_not_inherit_ownership(self):
        self.assertEqual(self.owner.execute("SELECT role FROM peak.admin_users").fetchall(),
                         [("admin",), ("admin",)])
        self.assertEqual(self.owner.execute("SELECT count(*) FROM peak.admin_audit WHERE action='migration'")
                         .fetchone(), (2,))

    def test_user_boundaries(self):
        first, second = self.ids
        with connect() as db:
            self.assertEqual(db.execute("SELECT user_id FROM peak.users").fetchall(), [])
        with user_transaction(first) as db:
            self.assertEqual(db.execute("SELECT user_id FROM peak.wallets").fetchall(), [(first,)])
            with self.assertRaises(psycopg.errors.InsufficientPrivilege), db.transaction():
                db.execute("INSERT INTO peak.user_settings(user_id) VALUES (%s)", (second,))
            with self.assertRaises(psycopg.errors.InsufficientPrivilege), db.transaction():
                db.execute("UPDATE peak.wallets SET balance = 1")
            with self.assertRaises(psycopg.errors.InsufficientPrivilege), db.transaction():
                db.execute("SELECT * FROM peak.sessions")

    def test_balance_and_journal_are_atomic(self):
        operation = uuid4()
        credit = "SELECT peak.post_entry(%s, 'test', %s)"
        amount = Decimal("12.00000001")
        with user_transaction(self.ids[0]) as db, self.assertRaises(psycopg.errors.InsufficientPrivilege):
            db.execute(credit, (operation, amount))
        with engine_transaction(self.ids[0]) as db:
            self.assertEqual(db.execute(credit, (operation, amount)).fetchone(), (amount,))
        with self.assertRaises(psycopg.errors.UniqueViolation):
            with engine_transaction(self.ids[0]) as db:
                db.execute(credit, (operation, amount))
        with self.assertRaises(psycopg.errors.CheckViolation):
            with engine_transaction(self.ids[0]) as db:
                db.execute(credit, (uuid4(), Decimal("-13")))
        with user_transaction(self.ids[0]) as db:
            self.assertEqual(db.execute("SELECT balance FROM peak.wallets").fetchone(), (amount,))
            self.assertEqual(db.execute("SELECT amount FROM peak.transactions").fetchall(), [(amount,)])
        with user_transaction(self.ids[1]) as db:
            self.assertEqual(db.execute("SELECT balance FROM peak.wallets").fetchone(), (Decimal(0),))
            self.assertEqual(db.execute("SELECT * FROM peak.transactions").fetchall(), [])
