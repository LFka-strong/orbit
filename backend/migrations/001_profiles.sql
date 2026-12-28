CREATE SCHEMA peak;
REVOKE ALL ON SCHEMA peak FROM PUBLIC;
GRANT USAGE ON SCHEMA peak TO peak_api;

CREATE DOMAIN peak.money AS numeric(28,8) CHECK (VALUE <> 'NaN');
CREATE TABLE peak.users (
    user_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    telegram_id bigint NOT NULL UNIQUE CHECK (telegram_id > 0),
    display_name text NOT NULL DEFAULT '',
    created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE peak.sessions (
    token_hash bytea PRIMARY KEY,
    user_id uuid NOT NULL REFERENCES peak.users,
    created_at timestamptz NOT NULL DEFAULT now(),
    expires_at timestamptz NOT NULL CHECK (expires_at > created_at),
    revoked_at timestamptz
);
CREATE INDEX ON peak.sessions(user_id);

CREATE TABLE peak.wallets (
    user_id uuid PRIMARY KEY REFERENCES peak.users,
    balance peak.money NOT NULL DEFAULT 0 CHECK (balance >= 0)
);

CREATE TABLE peak.transactions (
    user_id uuid NOT NULL REFERENCES peak.wallets,
    operation_id uuid NOT NULL,
    kind text NOT NULL CHECK (kind <> ''),
    amount peak.money NOT NULL CHECK (amount <> 0),
    balance_after peak.money NOT NULL CHECK (balance_after >= 0),
    created_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (user_id, operation_id)
);
CREATE INDEX ON peak.transactions(user_id, created_at);

-- The API may post an entry, but cannot update wallet balances or past entries directly.
CREATE FUNCTION peak.post_entry(op uuid, reason text, delta peak.money)
RETURNS peak.money LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
    owner_id uuid := nullif(current_setting('peak.user_id', true), '')::uuid;
    result peak.money;
BEGIN
    UPDATE peak.wallets SET balance = balance + delta
        WHERE user_id = owner_id RETURNING balance INTO STRICT result;
    INSERT INTO peak.transactions(user_id, operation_id, kind, amount, balance_after)
        VALUES (owner_id, op, reason, delta, result);
    RETURN result;
END
$$;
REVOKE ALL ON FUNCTION peak.post_entry(uuid, text, peak.money) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION peak.post_entry(uuid, text, peak.money) TO peak_api;

CREATE TABLE peak.user_settings (
    user_id uuid PRIMARY KEY REFERENCES peak.users,
    preferences jsonb NOT NULL DEFAULT '{}',
    chart jsonb NOT NULL DEFAULT '{}',
    updated_at timestamptz NOT NULL DEFAULT now()
);
GRANT SELECT ON peak.users, peak.wallets, peak.transactions TO peak_api;
GRANT SELECT, INSERT, UPDATE ON peak.user_settings TO peak_api;

-- Sessions are private until the authentication service is enabled.
DO $$
DECLARE rel text;
BEGIN
    FOREACH rel IN ARRAY ARRAY['users','sessions','wallets','transactions','user_settings'] LOOP
        EXECUTE format('ALTER TABLE peak.%I ENABLE ROW LEVEL SECURITY', rel);
        EXECUTE format('CREATE POLICY own_rows ON peak.%I TO peak_api
            USING (user_id = nullif(current_setting(''peak.user_id'', true), '''')::uuid)', rel);
    END LOOP;
END
$$;
