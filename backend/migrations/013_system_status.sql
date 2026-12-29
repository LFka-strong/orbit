-- Keep quote_at as the oldest instrument for the trading safety check in 006.
ALTER TABLE peak.engine_status ADD COLUMN newest_quote_at timestamptz,
                               ADD COLUMN feed_error_at timestamptz;
CREATE INDEX pending_by_time ON peak.trade_commands(submitted_at) WHERE result IS NULL;

CREATE FUNCTION peak.system_status(ticket bytea)
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
    SELECT jsonb_build_object(
        'checkedAt',floor(extract(epoch FROM now())*1000),
        'engineAt',floor(extract(epoch FROM s.completed_at)*1000),
        'engineOk',h.engine_ok,'executionOk',NOT h.recent_errors,
        'quoteAt',floor(extract(epoch FROM s.newest_quote_at)*1000),
        'oldestQuoteAt',floor(extract(epoch FROM s.quote_at)*1000),
        'quotesOk',h.quotes_ok,
        'feedErrorAt',floor(extract(epoch FROM s.feed_error_at)*1000),
        'queueOk',h.queue_ok,
        'oldestPendingAt',floor(extract(epoch FROM (
            SELECT submitted_at FROM peak.trade_commands
            WHERE result IS NULL ORDER BY submitted_at LIMIT 1
        ))*1000)
    )
    FROM peak.engine_status s CROSS JOIN peak.runtime_health() h
    WHERE s.singleton AND (SELECT peak.can_inspect(ticket))
$$;
REVOKE ALL ON FUNCTION peak.system_status(bytea) FROM PUBLIC,peak_engine;
GRANT EXECUTE ON FUNCTION peak.system_status(bytea) TO peak_api;
