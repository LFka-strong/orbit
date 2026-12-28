-- Only the database owner can change admission. New installations start closed.
CREATE TABLE peak.rollout (
    singleton boolean PRIMARY KEY DEFAULT true CHECK (singleton),
    mode text NOT NULL CHECK (mode IN ('paused','pilot','open')),
    pilot_ids bigint[] NOT NULL DEFAULT '{}'
);
INSERT INTO peak.rollout(mode) VALUES ('paused');

-- Serialize a mode change with in-flight writers, without blocking readers or the engine.
CREATE FUNCTION peak.admitted(tg bigint) RETURNS boolean
LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog AS $$
    SELECT mode='open' OR (mode='pilot' AND tg=ANY(pilot_ids))
    FROM peak.rollout WHERE singleton FOR SHARE
$$;
REVOKE ALL ON FUNCTION peak.admitted(bigint) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION peak.admitted(bigint) TO peak_api;

CREATE TABLE peak.engine_status (
    singleton boolean PRIMARY KEY DEFAULT true CHECK (singleton),
    completed_at timestamptz,
    quote_at timestamptz,
    failures bigint NOT NULL DEFAULT 0,
    failed_at timestamptz
);
INSERT INTO peak.engine_status DEFAULT VALUES;
GRANT SELECT, UPDATE ON peak.engine_status TO peak_engine;

CREATE FUNCTION peak.runtime_health()
RETURNS TABLE(engine_ok boolean, quotes_ok boolean, queue_ok boolean, recent_errors boolean)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
    SELECT coalesce(completed_at > now()-interval '10 seconds', false),
           coalesce(quote_at BETWEEN now()-interval '10 seconds' AND now()+interval '1 second', false),
           NOT EXISTS (SELECT FROM peak.trade_commands WHERE result IS NULL
                       AND submitted_at < now()-interval '10 seconds'),
           coalesce(failed_at > now()-interval '1 minute', false)
    FROM peak.engine_status WHERE singleton
$$;
REVOKE ALL ON FUNCTION peak.runtime_health() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION peak.runtime_health() TO peak_api;
