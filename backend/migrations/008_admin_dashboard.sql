-- Aggregate the trading ledger, never the truncated history in client snapshots.
CREATE INDEX trades_closed_at ON peak.trades(closed_at DESC, id DESC);
CREATE INDEX certificates_issued_at ON peak.certificates(issued_at);

CREATE FUNCTION peak.admin_dashboard(ticket bytea, period_start timestamptz, cutoff timestamptz,
                                     hourly boolean)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
    step interval := CASE WHEN hourly THEN interval '1 hour' ELSE interval '24 hours' END;
    report jsonb;
BEGIN
    IF NOT peak.can_inspect(ticket) THEN
        RETURN NULL;
    END IF;
    WITH challenges AS (
        -- The base plan has two qualification stages and fast has one.
        SELECT a.status, (a.progress->>'closed')::double precision AS failed_ms
        FROM peak.accounts a
        WHERE ((a.plan='base' AND a.stage<2) OR (a.plan='fast' AND a.stage=0))
          AND a.progress->>'demo' IS DISTINCT FROM 'true'
    ), points AS (
        SELECT date_bin(step,closed_at,period_start) AS bucket,
               count(*) AS closures, sum(net) AS pnl, 0 AS registrations
        FROM peak.trades
        WHERE closed_at>=period_start AND closed_at<cutoff GROUP BY 1
        UNION ALL
        SELECT date_bin(step,created_at,period_start),0,0,count(*) FROM peak.users
        WHERE created_at>=period_start AND created_at<cutoff GROUP BY 1
    ), series AS (
        SELECT bucket,sum(closures) AS closures,sum(pnl) AS pnl,sum(registrations) AS registrations
        FROM points GROUP BY bucket
    ), recent AS (
        SELECT t.user_id,t.symbol,t.net,t.closed_at,t.id
        FROM peak.trades t WHERE t.closed_at>=period_start AND t.closed_at<cutoff
        ORDER BY t.closed_at DESC,t.id DESC LIMIT 5
    )
    SELECT jsonb_build_object(
        'users',(SELECT count(*) FROM peak.users),
        'active',(SELECT count(*) FROM challenges WHERE status='active'),
        'failed',(SELECT count(*) FROM challenges WHERE status='failed'
                  AND failed_ms>=extract(epoch FROM period_start)*1000
                  AND failed_ms<extract(epoch FROM cutoff)*1000),
        'passed',(SELECT count(*) FROM peak.certificates c
                  JOIN peak.accounts a USING(user_id,account_id)
                  WHERE c.issued_at>=period_start AND c.issued_at<cutoff
                    AND c.title IN ('Этап 1 пройден','Этап 2 пройден')
                    AND a.plan IN ('base','fast') AND a.progress->>'demo' IS DISTINCT FROM 'true'),
        'buckets',(SELECT jsonb_object_agg(
                    (extract(epoch FROM (bucket-period_start))/extract(epoch FROM step))::int,
                    jsonb_build_object('closures',closures,'net',pnl::text,'registrations',registrations))
                   FROM series),
        'recent',(SELECT coalesce(jsonb_agg(jsonb_build_object(
                    'telegramId',u.telegram_id::text,'name',coalesce(nullif(s.preferences->>'name',''),u.display_name),
                    'pair',r.symbol,'closed',r.closed_at,'net',r.net::text)
                    ORDER BY r.closed_at DESC,r.id DESC),'[]'::jsonb)
                  FROM recent r JOIN peak.users u USING(user_id)
                  LEFT JOIN peak.user_settings s USING(user_id))
    ) INTO report;
    RETURN report;
END
$$;
REVOKE ALL ON FUNCTION peak.admin_dashboard(bytea,timestamptz,timestamptz,boolean) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION peak.admin_dashboard(bytea,timestamptz,timestamptz,boolean) TO peak_api;
