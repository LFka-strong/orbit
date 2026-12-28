CREATE TABLE peak.tournaments (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    name text NOT NULL,
    starts_at timestamptz NOT NULL,
    ends_at timestamptz NOT NULL CHECK (ends_at > starts_at)
);
GRANT SELECT ON peak.tournaments TO peak_api;

CREATE TABLE peak.accounts (
    user_id uuid NOT NULL REFERENCES peak.users,
    account_id uuid NOT NULL DEFAULT gen_random_uuid(),
    plan text NOT NULL,
    size peak.money NOT NULL CHECK (size > 0),
    balance peak.money NOT NULL,
    stage integer NOT NULL DEFAULT 0 CHECK (stage >= 0),
    status text NOT NULL DEFAULT 'active',
    tournament_id uuid REFERENCES peak.tournaments,
    progress jsonb NOT NULL DEFAULT '{}',
    created_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (user_id, account_id),
    UNIQUE (user_id, tournament_id)
);

CREATE TABLE peak.positions (
    user_id uuid NOT NULL,
    account_id uuid NOT NULL,
    id uuid NOT NULL DEFAULT gen_random_uuid(),
    symbol text NOT NULL,
    side smallint NOT NULL CHECK (side IN (-1, 1)),
    quantity numeric(32,16) NOT NULL CHECK (quantity > 0),
    entry_price numeric(32,16) NOT NULL CHECK (entry_price > 0),
    margin peak.money NOT NULL CHECK (margin > 0),
    take_profit numeric(32,16),
    stop_loss numeric(32,16),
    opened_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (user_id, account_id, id),
    FOREIGN KEY (user_id, account_id) REFERENCES peak.accounts
);

CREATE TABLE peak.orders (
    user_id uuid NOT NULL,
    account_id uuid NOT NULL,
    id uuid NOT NULL DEFAULT gen_random_uuid(),
    symbol text NOT NULL,
    side smallint NOT NULL CHECK (side IN (-1, 1)),
    kind text NOT NULL,
    quantity numeric(32,16) NOT NULL CHECK (quantity > 0),
    price numeric(32,16) NOT NULL CHECK (price > 0),
    take_profit numeric(32,16),
    stop_loss numeric(32,16),
    created_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (user_id, account_id, id),
    FOREIGN KEY (user_id, account_id) REFERENCES peak.accounts
);

CREATE TABLE peak.trades (
    user_id uuid NOT NULL,
    account_id uuid NOT NULL,
    id uuid NOT NULL DEFAULT gen_random_uuid(),
    symbol text NOT NULL,
    side smallint NOT NULL CHECK (side IN (-1, 1)),
    quantity numeric(32,16) NOT NULL CHECK (quantity > 0),
    entry_price numeric(32,16) NOT NULL CHECK (entry_price > 0),
    exit_price numeric(32,16) NOT NULL CHECK (exit_price > 0),
    fees peak.money NOT NULL,
    funding peak.money NOT NULL,
    net peak.money NOT NULL,
    opened_at timestamptz NOT NULL,
    closed_at timestamptz NOT NULL CHECK (closed_at >= opened_at),
    PRIMARY KEY (user_id, account_id, id),
    FOREIGN KEY (user_id, account_id) REFERENCES peak.accounts
);
CREATE INDEX ON peak.trades(user_id, account_id, closed_at);

CREATE TABLE peak.equity_history (
    user_id uuid NOT NULL,
    account_id uuid NOT NULL,
    recorded_at timestamptz NOT NULL,
    equity peak.money NOT NULL,
    PRIMARY KEY (user_id, account_id, recorded_at),
    FOREIGN KEY (user_id, account_id) REFERENCES peak.accounts
);

CREATE TABLE peak.daily_stats (
    user_id uuid NOT NULL,
    account_id uuid NOT NULL,
    day date NOT NULL,
    net peak.money NOT NULL,
    PRIMARY KEY (user_id, account_id, day),
    FOREIGN KEY (user_id, account_id) REFERENCES peak.accounts
);

CREATE TABLE peak.certificates (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id uuid NOT NULL,
    account_id uuid NOT NULL,
    title text NOT NULL,
    issued_at timestamptz NOT NULL DEFAULT now(),
    FOREIGN KEY (user_id, account_id) REFERENCES peak.accounts
);

CREATE TABLE peak.payouts (
    user_id uuid NOT NULL,
    account_id uuid NOT NULL,
    operation_id uuid NOT NULL,
    PRIMARY KEY (user_id, operation_id),
    FOREIGN KEY (user_id, operation_id) REFERENCES peak.transactions,
    FOREIGN KEY (user_id, account_id) REFERENCES peak.accounts
);

CREATE TABLE peak.notifications (
    user_id uuid NOT NULL REFERENCES peak.users,
    id uuid NOT NULL DEFAULT gen_random_uuid(),
    message text NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now(),
    read_at timestamptz,
    PRIMARY KEY (user_id, id)
);

DO $$
DECLARE rel text;
BEGIN
    FOREACH rel IN ARRAY ARRAY['accounts','orders','positions','trades','equity_history',
                                'daily_stats','certificates','payouts','notifications'] LOOP
        EXECUTE format('ALTER TABLE peak.%I ENABLE ROW LEVEL SECURITY', rel);
        EXECUTE format('CREATE POLICY own_rows ON peak.%I TO peak_api
            USING (user_id = nullif(current_setting(''peak.user_id'', true), '''')::uuid)', rel);
        EXECUTE format('GRANT SELECT ON peak.%I TO peak_api', rel);
    END LOOP;
END
$$;
GRANT UPDATE (read_at) ON peak.notifications TO peak_api;
