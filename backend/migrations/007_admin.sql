-- A pilot invitation never grants administrative access. Provision membership as peak_owner.
CREATE TABLE peak.admin_users (
    user_id uuid PRIMARY KEY REFERENCES peak.users
);
REVOKE ALL ON peak.admin_users FROM PUBLIC, peak_api, peak_engine;

-- Resolve the actor from the opaque session, independently of peak.user_id and the target.
CREATE FUNCTION peak.can_inspect(ticket bytea) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
    SELECT EXISTS (
        SELECT FROM peak.admin_users m JOIN peak.users u USING(user_id)
        CROSS JOIN peak.rollout r
        WHERE m.user_id=peak.session_user(ticket)
          AND (r.mode='open' OR (r.mode='pilot' AND u.telegram_id=ANY(r.pilot_ids)))
    )
$$;

CREATE FUNCTION peak.admin_people(ticket bytea, needle text, target bigint, skip_rows integer)
RETURNS TABLE(tg bigint, name text, registered timestamptz, accounts bigint,
              positions bigint, trades bigint, net numeric, matches bigint)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
    WITH profiles AS (
        SELECT u.user_id,u.telegram_id,u.created_at,
               coalesce(nullif(s.preferences->>'name',''),u.display_name) AS shown
        FROM peak.users u LEFT JOIN peak.user_settings s USING(user_id)
        WHERE (SELECT peak.can_inspect(ticket)) AND (target IS NULL OR u.telegram_id=target)
    ), page AS MATERIALIZED (
        SELECT *,count(*) OVER () AS total FROM profiles
        WHERE needle='' OR strpos(telegram_id::text,needle)>0 OR strpos(
            lower(translate(shown,'АБВГДЕЁЖЗИЙКЛМНОПРСТУФХЦЧШЩЪЫЬЭЮЯ','абвгдеёжзийклмнопрстуфхцчшщъыьэюя')),needle)>0
        ORDER BY created_at DESC,telegram_id DESC LIMIT 25 OFFSET skip_rows
    )
    SELECT p.telegram_id,p.shown,p.created_at,
        (SELECT count(*) FROM peak.accounts a WHERE a.user_id=p.user_id),
        (SELECT count(*) FROM peak.positions x WHERE x.user_id=p.user_id),
        t.n,t.result,p.total
    FROM page p CROSS JOIN LATERAL (
        SELECT count(*) AS n,coalesce(sum(net),0) AS result FROM peak.trades WHERE user_id=p.user_id
    ) t ORDER BY p.created_at DESC,p.telegram_id DESC
$$;

CREATE FUNCTION peak.admin_accounts(ticket bytea, target bigint)
RETURNS TABLE(account_id uuid, plan text, size numeric, demo boolean, created timestamptz)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
    SELECT a.account_id,a.plan,a.size,coalesce(a.progress->>'demo'='true',false),a.created_at
    FROM peak.accounts a JOIN peak.users u USING(user_id)
    WHERE (SELECT peak.can_inspect(ticket)) AND u.telegram_id=target
    ORDER BY a.created_at DESC,a.account_id DESC
$$;

CREATE FUNCTION peak.admin_activity(ticket bytea, target bigint, live boolean, account_filter uuid,
                                    pair_filter text, skip_rows integer)
RETURNS TABLE(account_id uuid, symbol text, side smallint, quantity numeric, entry_price numeric,
              exit_price numeric, opened_at timestamptz, closed_at timestamptz, net numeric,
              initial_qty numeric, initial_entry numeric, matches bigint)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
    WITH selected AS (
        SELECT u.user_id FROM peak.users u WHERE u.telegram_id=target AND (SELECT peak.can_inspect(ticket))
    ), events AS (
        SELECT t.id,t.account_id,t.symbol,t.side,t.quantity,t.entry_price,t.exit_price,
               t.opened_at,t.closed_at,t.net,t.details AS detail
        FROM selected s JOIN peak.trades t USING(user_id) WHERE NOT live
        UNION ALL
        SELECT p.id,p.account_id,p.symbol,p.side,p.quantity,p.entry_price,NULL,
               p.opened_at,NULL,NULL,pos.item
        FROM selected s JOIN peak.positions p USING(user_id)
        JOIN peak.accounts a USING(user_id,account_id)
        LEFT JOIN LATERAL jsonb_array_elements(a.progress->'positions') pos(item)
            ON pos.item->>'id'=p.id::text
        WHERE live
    )
    SELECT e.account_id,e.symbol,e.side,e.quantity,e.entry_price,e.exit_price,
           e.opened_at,e.closed_at,e.net,(e.detail->>'initialQty')::numeric,
           (e.detail->>'initialEntry')::numeric,count(*) OVER ()
    FROM events e
    WHERE (account_filter IS NULL OR account_filter=e.account_id)
      AND (pair_filter='' OR pair_filter=e.symbol)
    ORDER BY coalesce(e.closed_at,e.opened_at) DESC,e.id DESC,e.account_id DESC
    LIMIT 25 OFFSET skip_rows
$$;

REVOKE ALL ON FUNCTION peak.can_inspect(bytea),peak.admin_people(bytea,text,bigint,integer),
    peak.admin_accounts(bytea,bigint),peak.admin_activity(bytea,bigint,boolean,uuid,text,integer)
    FROM PUBLIC;
GRANT EXECUTE ON FUNCTION peak.can_inspect(bytea),peak.admin_people(bytea,text,bigint,integer),
    peak.admin_accounts(bytea,bigint),peak.admin_activity(bytea,bigint,boolean,uuid,text,integer)
    TO peak_api;
