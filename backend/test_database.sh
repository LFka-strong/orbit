#!/usr/bin/env bash
# Only run in an ephemeral cluster created by pg_virtualenv on the CI runner.
set -euo pipefail
: "${PG_CLUSTER_CONF_ROOT:?Run with pg_virtualenv}"
owner_pass=$(openssl rand -hex 24)
engine_pass=$(openssl rand -hex 24)
api_pass=$(openssl rand -hex 24)
psql -X -v ON_ERROR_STOP=1 -d postgres <<SQL
CREATE ROLE peak_engine LOGIN PASSWORD '$engine_pass';
CREATE ROLE peak_owner LOGIN PASSWORD '$owner_pass';
CREATE ROLE peak_api LOGIN PASSWORD '$api_pass';
CREATE DATABASE peak_ci OWNER peak_owner;
SQL
export ENGINE_DATABASE_URL="postgresql://peak_engine:$engine_pass@127.0.0.1:$PGPORT/peak_ci"
export MIGRATION_DATABASE_URL="postgresql://peak_owner:$owner_pass@127.0.0.1:$PGPORT/peak_ci"
export DATABASE_URL="postgresql://peak_api:$api_pass@127.0.0.1:$PGPORT/peak_ci"
python -m unittest backend.test_postgres backend.test_auth_db backend.test_trading backend.test_sync -v
