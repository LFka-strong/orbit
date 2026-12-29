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
python -m unittest backend.test_postgres -v
psql -X -v ON_ERROR_STOP=1 -d peak_ci -c "UPDATE peak.rollout SET mode='open'"
node backend/engine/test-cycle.cjs 100
python -m unittest backend.test_auth_db backend.test_trading backend.test_sync -v

# The source is still peak_ci. Restore creates its own independent cluster.
psql -X -v ON_ERROR_STOP=1 -d peak_ci -f backend/backup/access.sql
backup_pass=$(openssl rand -hex 24)
psql -X -v ON_ERROR_STOP=1 -d peak_ci -c "ALTER ROLE peak_backup PASSWORD '$backup_pass'"
major=$(psql -XAt -d peak_ci -c "SELECT current_setting('server_version_num')::int / 10000")
export PATH="/usr/lib/postgresql/$major/bin:$PATH"
PGUSER=peak_backup PGPASSWORD="$backup_pass" PGHOST=127.0.0.1 PGDATABASE=peak_ci \
    python -m unittest backend.backup.test_drill -v

# The pilot is only opened after the encrypted backup has been restored and verified.
python -m unittest backend.test_browser -v
python -m unittest backend.test_rollout -v
python -m unittest backend.test_telemetry -v
python -m unittest backend.test_reviews -v
python -m unittest backend.test_finance -v
python -m unittest backend.test_operations -v
python -m unittest backend.test_admin -v
