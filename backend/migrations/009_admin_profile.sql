-- Session cleanup must not erase the last successful login. Reusing an existing
-- Mini App session does not insert a new row and therefore does not advance it.
ALTER TABLE peak.users ADD COLUMN last_login_at timestamptz;
UPDATE peak.users u SET last_login_at=s.latest
FROM (SELECT user_id,max(created_at) AS latest FROM peak.sessions GROUP BY user_id) s
WHERE u.user_id=s.user_id;

CREATE FUNCTION peak.remember_login() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
BEGIN
    UPDATE peak.users SET last_login_at=greatest(last_login_at,NEW.created_at)
    WHERE user_id=NEW.user_id;
    RETURN NEW;
END
$$;
REVOKE ALL ON FUNCTION peak.remember_login() FROM PUBLIC;
CREATE TRIGGER remember_login AFTER INSERT ON peak.sessions
FOR EACH ROW EXECUTE FUNCTION peak.remember_login();

CREATE FUNCTION peak.admin_profile(ticket bytea, target bigint, skip_rows integer)
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
    SELECT jsonb_build_object(
        'lastLogin',u.last_login_at,'balance',w.balance::text,
        'accounts',coalesce((
            SELECT jsonb_agg(jsonb_build_object(
                'id',a.account_id,'plan',a.plan,'size',a.size::text,'stage',a.stage,
                'status',a.status,'demo',coalesce(a.progress->>'demo'='true',false),
                'created',a.created_at,'closed',a.progress->'closed',
                'reason',a.progress->>'reason','equitySince',a.progress->'equitySince'
            ) ORDER BY (a.status='active') DESC,a.created_at DESC,a.account_id)
            FROM peak.accounts a WHERE a.user_id=u.user_id
        ),'[]'::jsonb),
        'total',(SELECT count(*) FROM peak.transactions t WHERE t.user_id=u.user_id),
        'items',coalesce((
            SELECT jsonb_agg(jsonb_build_object('at',t.created_at,'kind',t.kind,
                'amount',t.amount::text,'balance',t.balance_after::text)
                ORDER BY t.created_at DESC,t.operation_id DESC)
            FROM (SELECT * FROM peak.transactions WHERE user_id=u.user_id
                  ORDER BY created_at DESC,operation_id DESC LIMIT 25 OFFSET skip_rows) t
        ),'[]'::jsonb)
    ) FROM peak.users u LEFT JOIN peak.wallets w USING(user_id)
    WHERE (SELECT peak.can_inspect(ticket)) AND u.telegram_id=target
$$;

CREATE FUNCTION peak.admin_performance(ticket bytea, target bigint, aid uuid,
                                      since_at timestamptz, until_at timestamptz)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
    uid uuid;
    metrics jsonb;
    curve jsonb;
BEGIN
    IF NOT peak.can_inspect(ticket) THEN RETURN NULL; END IF;
    SELECT u.user_id INTO uid FROM peak.users u JOIN peak.accounts a USING(user_id)
    WHERE u.telegram_id=target AND a.account_id=aid;
    IF NOT FOUND THEN RETURN NULL; END IF;

    SELECT jsonb_build_object('count',count(*),'wins',count(*) FILTER (WHERE net>0),
        'grossProfit',coalesce(sum(net) FILTER (WHERE net>0),0)::text,
        'grossLoss',coalesce(-sum(net) FILTER (WHERE net<0),0)::text,
        'meanMs',avg(extract(epoch FROM closed_at-opened_at)*1000))
    INTO metrics FROM peak.trades WHERE user_id=uid AND account_id=aid
        AND closed_at BETWEEN since_at AND until_at;

    -- Compute drawdown from every observation before reducing the chart payload.
    -- Each time bucket retains its endpoints, both extremes and explicit breaks.
    WITH samples AS (
        SELECT recorded_at AS at_time,equity,kind,max(equity) OVER (ORDER BY recorded_at) AS high,
            floor(320*extract(epoch FROM recorded_at-since_at) /
                greatest(1,extract(epoch FROM until_at-since_at))) AS bucket
        FROM peak.equity_history WHERE user_id=uid AND account_id=aid AND kind<>'replay'
            AND recorded_at BETWEEN since_at AND until_at
    ), marked AS (
        SELECT *,min(at_time) OVER part AS first_at,max(at_time) OVER part AS last_at,
            row_number() OVER (PARTITION BY bucket ORDER BY equity,at_time) AS rank_in_bucket,
            count(*) OVER part AS bucket_size
        FROM samples WINDOW part AS (PARTITION BY bucket)
    )
    SELECT jsonb_build_object(
        'drawdown',CASE WHEN count(*)>=2 THEN max((high-equity)/nullif(high,0)) FILTER (WHERE high>0) END,
        'gaps',bool_or(kind='gap'),
        'points',coalesce(jsonb_agg(jsonb_build_array(round(extract(epoch FROM at_time)*1000),equity,kind)
                                    ORDER BY at_time)
            FILTER (WHERE at_time IN (first_at,last_at) OR rank_in_bucket IN (1,bucket_size) OR kind='gap'),
            '[]'::jsonb)
    ) INTO curve FROM marked;
    RETURN metrics || curve;
END
$$;

REVOKE ALL ON FUNCTION peak.admin_profile(bytea,bigint,integer),
    peak.admin_performance(bytea,bigint,uuid,timestamptz,timestamptz) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION peak.admin_profile(bytea,bigint,integer),
    peak.admin_performance(bytea,bigint,uuid,timestamptz,timestamptz) TO peak_api;
