"""A single age envelope contains a JSON line followed by a custom pg_dump."""
import hashlib
import json
import os
import re
import subprocess
from datetime import datetime, timezone
from pathlib import Path
from tempfile import TemporaryDirectory
from uuid import uuid4

import httpx
import psycopg
from psycopg import sql


def utc():
    return datetime.now(timezone.utc).isoformat(timespec="seconds")


def fingerprint(db):
    """Hash every row in primary-key order without loading entire tables into RAM."""
    db.execute("SET LOCAL TIME ZONE 'UTC'")
    db.execute("SET LOCAL DateStyle TO 'ISO, YMD'")
    db.execute("SET LOCAL row_security = off")
    tables = db.execute("""
        SELECT n.nspname, t.relname,
               ARRAY(SELECT a.attname FROM pg_constraint c
                     CROSS JOIN LATERAL unnest(c.conkey) WITH ORDINALITY AS k(num, pos)
                     JOIN pg_attribute a ON a.attrelid=t.oid AND a.attnum=k.num
                     WHERE c.conrelid=t.oid AND c.contype='p' ORDER BY k.pos)
        FROM pg_class t JOIN pg_namespace n ON n.oid=t.relnamespace
        WHERE t.relkind='r' AND n.nspname IN ('peak', 'public') ORDER BY 1, 2
    """).fetchall()
    result = {}
    for schema, table, keys in tables:
        if not keys:
            raise ValueError(f"No primary key on {schema}.{table}")
        command = sql.SQL("COPY (SELECT * FROM {} ORDER BY {}) TO STDOUT").format(
            sql.Identifier(schema, table), sql.SQL(", ").join(map(sql.Identifier, keys)))
        digest = hashlib.sha256()
        rows = 0
        with db.cursor().copy(command) as stream:
            for block in stream:
                digest.update(block)
                rows += 1
        result[f"{schema}.{table}"] = {"rows": rows, "sha256": digest.hexdigest()}
    required = {"users", "wallets", "transactions", "accounts", "positions", "orders", "trades", "user_settings"}
    if any("peak." + table not in result for table in required):
        raise ValueError("Incomplete PeakFunded schema")
    return result


def encrypt(path, recipient, release):
    if not re.fullmatch(r"[a-f0-9]{40}", release):
        raise ValueError("Expected the deployed Git revision")
    # Both libpq clients inherit the same connection settings. Do not put credentials in argv.
    with psycopg.connect("", connect_timeout=5) as db:
        db.execute("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ, READ ONLY")
        snapshot, role = db.execute("SELECT pg_export_snapshot(), current_user").fetchone()
        if role != "peak_backup":
            raise ValueError("Run as peak_backup")
        header = dict(format=1, snapshot_at=utc(), release=release,
                      postgres=db.info.server_version, tables=fingerprint(db))
        with path.open("xb") as output, subprocess.Popen(
                ["age", "-r", recipient], stdin=subprocess.PIPE, stdout=output) as cipher:
            with cipher.stdin as pipe:
                pipe.write(json.dumps(header).encode() + b"\n")
                pipe.flush()
                subprocess.run(["pg_dump", "--no-password", "--format=custom", "--lock-wait-timeout=10s",
                                "--snapshot=" + snapshot], stdout=pipe, check=True)
            if cipher.wait():
                raise RuntimeError("Encryption failed")
    return header


def checksum(stream):
    return hashlib.file_digest(stream, "sha256").hexdigest()


def upload(path, remote):
    if not re.fullmatch(r"[A-Za-z0-9_-]+:[A-Za-z0-9_./-]+", remote):
        raise ValueError("Expected an rclone remote and prefix")
    destination = remote.rstrip("/") + "/" + path.name
    with path.open("rb") as stream:
        expected = checksum(stream)
    subprocess.run(["rclone", "copyto", "--immutable", str(path), destination], check=True)
    # Verify an actual read, including multipart uploads where the ETag isn't a file hash.
    with subprocess.Popen(["rclone", "cat", destination], stdout=subprocess.PIPE) as readback:
        actual = checksum(readback.stdout)
        if readback.wait() or actual != expected:
            raise RuntimeError("Offsite verification failed")
    return expected


def backup(state, remote, recipient, release):
    name = datetime.now(timezone.utc).strftime("%Y%m%dT%H%M%SZ-") + uuid4().hex + ".peak.age"
    with TemporaryDirectory(dir=state) as work:
        path = Path(work) / name
        header = encrypt(path, recipient, release)
        digest = upload(path, remote)
        receipt = dict(object=name, sha256=digest, bytes=path.stat().st_size,
                       release=release, snapshot_at=header["snapshot_at"], verified_at=utc())
        temp = Path(work) / "receipt.json"
        temp.write_text(json.dumps(receipt) + "\n", encoding="utf-8")
        temp.replace(state / "last-success.json")
    print(json.dumps(receipt), flush=True)
    return receipt


def ping(url, suffix=""):
    if not url.startswith("https://"):
        raise ValueError("HTTPS required")
    response = httpx.post(url.rstrip("/") + suffix, timeout=10, follow_redirects=False)
    response.raise_for_status()


def daily():
    os.umask(0o077)
    monitor = os.environ["PEAK_HEARTBEAT"]
    try:
        backup(Path(os.environ["STATE_DIRECTORY"]), os.environ["PEAK_REMOTE"],
               os.environ["PEAK_RECIPIENT"], os.environ["PEAK_REVISION"])
        ping(monitor)
    except Exception as error:
        # Never put the secret heartbeat URL, connection string or response body in the journal.
        print("Backup job failed:", type(error).__name__, flush=True)
        try:
            ping(monitor, "/fail")
        except Exception as alert:
            print("Failure ping unavailable:", type(alert).__name__, flush=True)
        raise SystemExit(1) from None


if __name__ == "__main__":
    daily()
