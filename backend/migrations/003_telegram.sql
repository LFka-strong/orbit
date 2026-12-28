-- Only the digest of a session cookie is kept. A signed Mini App launch can
-- establish one session. Keep its proof until the launch has expired.
CREATE TABLE peak.telegram_launches (
    proof bytea PRIMARY KEY,
    session_hash bytea REFERENCES peak.sessions(token_hash) ON DELETE SET NULL,
    expires_at timestamptz NOT NULL
);
CREATE INDEX ON peak.telegram_launches(expires_at);
CREATE INDEX ON peak.sessions(expires_at);

CREATE FUNCTION peak.session_user(ticket bytea) RETURNS uuid
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
    SELECT user_id FROM peak.sessions
    WHERE token_hash = ticket AND revoked_at IS NULL AND expires_at > now()
$$;

CREATE FUNCTION peak.telegram_login(
    tg bigint, display text, ticket bytea, previous bytea, proof_hash bytea
) RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
    uid uuid;
BEGIN
    DELETE FROM peak.telegram_launches WHERE expires_at <= now();
    DELETE FROM peak.sessions WHERE expires_at <= now();

    -- An already authenticated reload may reuse its own launch without renewing the session.
    IF proof_hash IS NOT NULL AND EXISTS (
        SELECT 1 FROM peak.telegram_launches
        WHERE proof = proof_hash AND session_hash = previous
          AND peak.session_user(previous) IS NOT NULL
    ) THEN
        RETURN false;
    END IF;

    INSERT INTO peak.users(telegram_id, display_name) VALUES (tg, display)
        ON CONFLICT (telegram_id) DO NOTHING RETURNING user_id INTO uid;
    IF FOUND THEN
        INSERT INTO peak.wallets(user_id, balance) VALUES (uid, 1000);
        INSERT INTO peak.transactions(user_id, operation_id, kind, amount, balance_after)
            VALUES (uid, gen_random_uuid(), 'welcome', 1000, 1000);
        INSERT INTO peak.user_settings(user_id) VALUES (uid);
    ELSE
        UPDATE peak.users SET display_name = display WHERE telegram_id = tg
            RETURNING user_id INTO STRICT uid;
    END IF;

    UPDATE peak.sessions SET revoked_at = now()
        WHERE token_hash = previous AND revoked_at IS NULL;
    INSERT INTO peak.sessions(token_hash, user_id, expires_at)
        VALUES (ticket, uid, now() + interval '7 days');
    IF proof_hash IS NOT NULL THEN
        INSERT INTO peak.telegram_launches(proof, session_hash, expires_at)
            VALUES (proof_hash, ticket, now() + interval '6 minutes');
    END IF;
    RETURN true;
END
$$;

CREATE FUNCTION peak.logout(ticket bytea, everywhere boolean) RETURNS void
LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog AS $$
    UPDATE peak.sessions SET revoked_at = now()
    WHERE user_id = peak.session_user(ticket) AND (everywhere OR token_hash = ticket)
      AND revoked_at IS NULL
$$;

REVOKE ALL ON FUNCTION peak.session_user(bytea),
    peak.telegram_login(bigint,text,bytea,bytea,bytea), peak.logout(bytea,boolean) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION peak.session_user(bytea),
    peak.telegram_login(bigint,text,bytea,bytea,bytea), peak.logout(bytea,boolean) TO peak_api;
