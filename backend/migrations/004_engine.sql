-- Provision peak_engine separately from peak_api and the database owner.
CREATE TABLE peak.trade_commands (
    user_id uuid NOT NULL REFERENCES peak.users,
    request_id uuid NOT NULL,
    seq bigint GENERATED ALWAYS AS IDENTITY UNIQUE,
    payload jsonb NOT NULL,
    submitted_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    result jsonb,
    PRIMARY KEY (user_id, request_id)
);
CREATE INDEX ON peak.trade_commands (user_id, seq) WHERE result IS NULL;
CREATE INDEX ON peak.accounts (user_id) WHERE status = 'active';
ALTER TABLE peak.trade_commands ENABLE ROW LEVEL SECURITY;
CREATE POLICY own_commands ON peak.trade_commands TO peak_api
    USING (user_id = nullif(current_setting('peak.user_id', true), '')::uuid);
GRANT SELECT, INSERT (user_id, request_id, payload) ON peak.trade_commands TO peak_api;

ALTER TABLE peak.trades ADD COLUMN details jsonb NOT NULL DEFAULT '{}';
ALTER TABLE peak.equity_history ADD COLUMN kind text NOT NULL DEFAULT 'live';
CREATE TABLE peak.balance_history (
    user_id uuid NOT NULL,
    account_id uuid NOT NULL,
    seq bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    recorded_at timestamptz NOT NULL,
    balance peak.money NOT NULL,
    FOREIGN KEY (user_id, account_id) REFERENCES peak.accounts
);
CREATE INDEX ON peak.balance_history (user_id, account_id, recorded_at);
ALTER TABLE peak.balance_history ENABLE ROW LEVEL SECURITY;
CREATE POLICY own_balances ON peak.balance_history TO peak_api
    USING (user_id = nullif(current_setting('peak.user_id', true), '')::uuid);
GRANT SELECT ON peak.balance_history TO peak_api;

CREATE FUNCTION peak.engine_users() RETURNS SETOF uuid
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
    -- Idle accounts need only minute/day boundaries. A queued command always wakes its owner.
    SELECT user_id FROM peak.accounts WHERE status = 'active' AND (
        jsonb_array_length(progress->'positions') > 0 OR jsonb_array_length(progress->'orders') > 0
        OR (progress->>'clock')::bigint < extract(epoch FROM date_trunc('minute',now())) * 1000
    )
    UNION SELECT user_id FROM peak.trade_commands WHERE result IS NULL
$$;
REVOKE ALL ON FUNCTION peak.engine_users() FROM PUBLIC;
GRANT USAGE ON SCHEMA peak TO peak_engine;
GRANT EXECUTE ON FUNCTION peak.engine_users(), peak.post_entry(uuid,text,peak.money) TO peak_engine;
GRANT SELECT ON peak.wallets, peak.accounts, peak.trade_commands, peak.positions, peak.orders,
    peak.daily_stats, peak.equity_history TO peak_engine;
GRANT UPDATE (result) ON peak.trade_commands TO peak_engine;
GRANT INSERT, UPDATE ON peak.accounts, peak.daily_stats, peak.equity_history TO peak_engine;
GRANT INSERT, DELETE ON peak.positions, peak.orders TO peak_engine;
GRANT INSERT ON peak.trades, peak.balance_history, peak.payouts, peak.notifications,
    peak.certificates TO peak_engine;
DO $$
DECLARE rel text;
BEGIN
    FOREACH rel IN ARRAY ARRAY['wallets','accounts','positions','orders','trades','balance_history',
            'payouts','notifications','certificates','daily_stats','equity_history','trade_commands'] LOOP
        EXECUTE format('CREATE POLICY engine_rows ON peak.%I TO peak_engine
            USING (user_id = nullif(current_setting(''peak.user_id'', true), '''')::uuid)', rel);
    END LOOP;
END
$$;
