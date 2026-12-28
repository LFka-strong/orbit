"""Offline restore only. A target DSN or an existing data directory is never accepted."""
import argparse
import json
import os
import subprocess
import sys
import time
from contextlib import contextmanager
from pathlib import Path
from tempfile import TemporaryDirectory

import psycopg

from .archive import checksum, fingerprint


@contextmanager
def isolated_cluster(target):
    # No inherited libpq service, hostaddr, DSN, role, startup options or TCP listener.
    target.mkdir(mode=0o700, exist_ok=False)
    with TemporaryDirectory(prefix="peak-", dir="/tmp") as sock:
        env = {"PATH": os.environ["PATH"], "LC_ALL": "C", "PGHOST": sock,
               "PGPORT": "5432", "PGDATABASE": "peak_restore"}
        subprocess.run(["initdb", "-D", str(target), "--auth-local=peer", "--auth-host=reject",
                        "--encoding=UTF8", "--no-locale", "--data-checksums"],
                       check=True, env=env, stdout=subprocess.DEVNULL)
        # A later manual start must not silently expose the restored data on a default listener.
        with (target / "postgresql.conf").open("a", encoding="utf-8") as config:
            config.write("\nlisten_addresses = ''\nunix_socket_directories = ''\n")
        ctl = ["pg_ctl", "-D", str(target), "-w"]
        subprocess.run([*ctl, "-l", str(target / "recovery.log"), "-o",
                        f"-h '' -k {sock} -c unix_socket_permissions=0700", "start"], check=True, env=env)
        try:
            subprocess.run(["psql", "-X", "-w", "-d", "postgres", "-v", "ON_ERROR_STOP=1"], input=b"""
                CREATE ROLE peak_owner LOGIN;
                CREATE ROLE peak_api LOGIN;
                CREATE ROLE peak_engine LOGIN;
                CREATE ROLE peak_backup NOLOGIN;
                CREATE DATABASE peak_restore OWNER peak_owner;
                REVOKE ALL ON DATABASE peak_restore FROM PUBLIC;
                GRANT CONNECT ON DATABASE peak_restore TO peak_api, peak_engine;
            """, check=True, env=env, stdout=subprocess.DEVNULL)
            yield env
        finally:
            subprocess.run([*ctl, "stop", "-m", "fast"], check=True, env=env)


def restore(archive, expected, identity, target):
    started = time.monotonic()
    with archive.open("rb") as stream:
        if checksum(stream) != expected:
            raise ValueError("Archive differs from the trusted receipt")
        stream.seek(0)
        with isolated_cluster(target.resolve()) as env:
            # Unbuffered reads keep pg_restore's first bytes in the pipe after the JSON line.
            with subprocess.Popen(["age", "-d", "-i", str(identity)], stdin=stream, stdout=subprocess.PIPE,
                                  bufsize=0, env=env) as plain:
                with plain.stdout as pipe:
                    header = json.loads(pipe.readline(1024 * 1024))
                    if header["format"] != 1:
                        raise ValueError("Unsupported backup")
                    subprocess.run(["pg_restore", "-w", "--single-transaction", "--no-owner",
                                    "--role=peak_owner", "-d", env["PGDATABASE"]],
                                   stdin=pipe, check=True, env=env)
                if plain.wait():
                    raise RuntimeError("Archive authentication failed")
            # Use psql's isolated environment for verification too. Never consult a supplied DATABASE_URL.
            report = subprocess.run([sys.executable, "-m", "backend.backup.restore", "--fingerprint"],
                                    env=env, stdout=subprocess.PIPE, check=True)
            actual = json.loads(report.stdout)
            if actual != header["tables"]:
                raise RuntimeError("Restored data differs from snapshot")
    return dict(seconds=round(time.monotonic()-started, 3), snapshot_at=header["snapshot_at"],
                release=header["release"], tables={key: item["rows"] for key, item in actual.items()})


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("archive", type=Path)
    parser.add_argument("identity", type=Path)
    parser.add_argument("sha256", help="Digest from a trusted copy of the receipt")
    parser.add_argument("target", type=Path, help="New data directory on the isolated recovery host")
    args = parser.parse_args()
    print(json.dumps(restore(args.archive, args.sha256, args.identity, args.target)))


if __name__ == "__main__":
    if sys.argv[1:] == ["--fingerprint"]:
        with psycopg.connect("") as db:
            if db.info.dbname != "peak_restore" or not db.info.host.startswith("/tmp/peak-"):
                raise RuntimeError("Expected the private recovery cluster")
            print(json.dumps(fingerprint(db)))
    else:
        main()
