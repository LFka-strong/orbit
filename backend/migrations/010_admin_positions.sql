-- Updated in the same transaction as the account and its open positions.
ALTER TABLE peak.accounts ADD COLUMN live_risk jsonb;

CREATE FUNCTION peak.admin_positions(ticket bytea)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
    report jsonb;
BEGIN
    IF NOT peak.can_inspect(ticket) THEN RETURN NULL; END IF;
    WITH open_positions AS (
        SELECT p.user_id,p.account_id,
               jsonb_agg(jsonb_build_object(
                   'id',p.id,'pair',p.symbol,'side',p.side,'qty',p.quantity::text,
                   'entry',p.entry_price::text,'margin',p.margin::text,
                   'tp',p.take_profit::text,'sl',p.stop_loss::text
               ) ORDER BY p.opened_at,p.id) AS positions
        FROM peak.positions p GROUP BY p.user_id,p.account_id
    )
    SELECT jsonb_build_object(
        'now',floor(extract(epoch FROM now())*1000),
        'engineAt',floor(extract(epoch FROM e.completed_at)*1000),
        'quoteAt',floor(extract(epoch FROM e.quote_at)*1000),
        'items',coalesce((
            SELECT jsonb_agg(jsonb_build_object(
                'telegramId',u.telegram_id::text,
                'name',coalesce(nullif(s.preferences->>'name',''),u.display_name),
                'accountId',a.account_id,'plan',a.plan,'size',a.size::text,
                'demo',coalesce(a.progress->>'demo'='true',false),
                'risk',a.live_risk,'positions',p.positions
            ) ORDER BY a.account_id,u.telegram_id)
            FROM open_positions p JOIN peak.accounts a USING(user_id,account_id)
            JOIN peak.users u USING(user_id) LEFT JOIN peak.user_settings s USING(user_id)
            WHERE a.status='active'
        ),'[]'::jsonb)
    ) INTO report FROM peak.engine_status e WHERE singleton;
    RETURN report;
END
$$;
REVOKE ALL ON FUNCTION peak.admin_positions(bytea) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION peak.admin_positions(bytea) TO peak_api;
