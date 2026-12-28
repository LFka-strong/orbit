import os
from contextlib import contextmanager
from uuid import UUID

import psycopg


def connect():
    return psycopg.connect(os.environ["DATABASE_URL"], connect_timeout=3,
                           options="-c statement_timeout=5000 -c lock_timeout=3000")


@contextmanager
def user_transaction(user_id: UUID):
    """Use only the identity established by the server, never a request parameter."""
    with connect() as db:
        db.execute("SELECT set_config('peak.user_id', %s, true)", (str(user_id),))
        yield db
