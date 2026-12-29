-- The legacy payout ledger represents completed virtual credits, never cash.
CREATE TABLE peak.payout_requests (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id uuid NOT NULL, account_id uuid NOT NULL, request_id uuid NOT NULL,
    created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    profit peak.money, share integer CHECK (share IN (80,90)), days integer,
    amount peak.money NOT NULL CHECK (amount>0),
    state text NOT NULL DEFAULT 'pending'
        CHECK(state IN ('pending','approved','queued','rejected','paid','stale')),
    finished_at timestamptz, operation_id uuid,
    FOREIGN KEY(user_id,account_id) REFERENCES peak.accounts,
    FOREIGN KEY(user_id,operation_id) REFERENCES peak.transactions,
    UNIQUE(user_id,request_id), UNIQUE(user_id,operation_id),
    CHECK((state='paid')=(operation_id IS NOT NULL)),
    CHECK(state='paid' OR (profit IS NOT NULL AND profit>0 AND share IS NOT NULL AND days>=5 AND days IS NOT NULL))
);
CREATE UNIQUE INDEX one_live_payout ON peak.payout_requests(user_id,account_id)
    WHERE state IN ('pending','approved','queued');
CREATE INDEX payout_queue ON peak.payout_requests(user_id) WHERE state='queued';
CREATE INDEX payout_dates ON peak.payout_requests(created_at DESC);
INSERT INTO peak.payout_requests(user_id,account_id,request_id,created_at,amount,state,finished_at,operation_id)
SELECT p.user_id,p.account_id,p.operation_id,t.created_at,t.amount,'paid',t.created_at,t.operation_id
FROM peak.payouts p JOIN peak.transactions t USING(user_id,operation_id) WHERE t.kind='payout';

CREATE TABLE peak.payout_decisions (
    request uuid NOT NULL REFERENCES peak.payout_requests,
    action text NOT NULL CHECK(action IN ('approve','reject','credit')),
    actor bigint NOT NULL, at timestamptz NOT NULL DEFAULT clock_timestamp(),
    reason text, PRIMARY KEY(request,action)
);
-- Reserved for reconciled external receipts only. No application role may populate this table.
CREATE TABLE peak.confirmed_operations (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    receipt text NOT NULL UNIQUE CHECK(length(receipt) BETWEEN 1 AND 128),
    user_id uuid NOT NULL, account_id uuid NOT NULL,
    kind text NOT NULL CHECK(kind IN ('purchase','payout')),
    amount peak.money NOT NULL CHECK(amount>0), currency text NOT NULL CHECK(currency ~ '^[A-Z]{3}$'),
    confirmed_at timestamptz NOT NULL,
    FOREIGN KEY(user_id,account_id) REFERENCES peak.accounts
);
CREATE INDEX confirmed_dates ON peak.confirmed_operations(confirmed_at DESC);
CREATE INDEX purchase_dates ON peak.transactions(created_at DESC) WHERE kind='challenge';
REVOKE ALL ON peak.payout_requests,peak.payout_decisions,peak.confirmed_operations FROM PUBLIC,peak_api,peak_engine;
ALTER TABLE peak.payout_requests ENABLE ROW LEVEL SECURITY;
CREATE POLICY own_payout_requests ON peak.payout_requests FOR SELECT TO peak_api,peak_engine
    USING(user_id=nullif(current_setting('peak.user_id',true),'')::uuid);
GRANT SELECT ON peak.payout_requests TO peak_api,peak_engine;
CREATE TRIGGER sync_profile AFTER INSERT OR UPDATE ON peak.payout_requests
    FOR EACH ROW EXECUTE FUNCTION peak.touch_profile();

CREATE OR REPLACE FUNCTION peak.engine_users() RETURNS SETOF uuid
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
    SELECT user_id FROM peak.accounts WHERE status='active' AND (
        jsonb_array_length(progress->'positions')>0 OR jsonb_array_length(progress->'orders')>0
        OR (progress->>'clock')::bigint < extract(epoch FROM date_trunc('minute',now())) * 1000
    )
    UNION SELECT user_id FROM peak.trade_commands WHERE result IS NULL
    UNION SELECT user_id FROM peak.payout_requests WHERE state='queued'
$$;

CREATE FUNCTION peak.request_payout(aid uuid,rid uuid,gain numeric,percent integer,profitable integer,due numeric)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE uid uuid:=nullif(current_setting('peak.user_id',true),'')::uuid;
BEGIN
    INSERT INTO peak.payout_requests(user_id,account_id,request_id,profit,share,days,amount)
    VALUES(uid,aid,rid,gain,percent,profitable,due) ON CONFLICT DO NOTHING;
    IF NOT FOUND THEN RETURN false; END IF;
    INSERT INTO peak.notifications(user_id,message,kind) VALUES(uid,'Заявка на виртуальную выплату отправлена','ok');
    RETURN true;
END
$$;

-- Runs in the same engine transaction as the account reset, certificate and journal.
CREATE FUNCTION peak.finish_payout(item uuid,credited numeric) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE
    uid uuid:=nullif(current_setting('peak.user_id',true),'')::uuid;
    p peak.payout_requests;
BEGIN
    SELECT * INTO STRICT p FROM peak.payout_requests WHERE id=item AND user_id=uid AND state='queued' FOR UPDATE;
    IF credited IS NULL THEN
        UPDATE peak.payout_requests SET state='stale',finished_at=clock_timestamp() WHERE id=item;
        INSERT INTO peak.notifications(user_id,message,kind)
        VALUES(uid,'Условия выплаты изменились. Проверьте счёт и подайте заявку заново.','warn');
        RETURN;
    END IF;
    IF credited<>p.amount THEN RAISE EXCEPTION 'payout amount mismatch'; END IF;
    PERFORM peak.post_entry(item,'payout',p.amount);
    INSERT INTO peak.payouts(user_id,account_id,operation_id) VALUES(uid,p.account_id,item);
    UPDATE peak.payout_requests SET operation_id=item,state='paid',finished_at=clock_timestamp() WHERE id=item;
END
$$;
REVOKE ALL ON FUNCTION peak.request_payout(uuid,uuid,numeric,integer,integer,numeric),
    peak.finish_payout(uuid,numeric) FROM PUBLIC,peak_api;
GRANT EXECUTE ON FUNCTION peak.request_payout(uuid,uuid,numeric,integer,integer,numeric),
    peak.finish_payout(uuid,numeric) TO peak_engine;

CREATE FUNCTION peak.finance_decide(ticket bytea,expected_actor bigint,item uuid,op text,why text,expected text)
RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE
    author bigint;
    tg bigint;
    p peak.payout_requests;
    next_state text;
    outcome text:='conflict';
BEGIN
    IF expected IS NULL OR expected NOT IN ('pending','approved') OR op IS NULL OR op NOT IN ('approve','reject','credit') OR
        (op='reject' AND (why IS NULL OR length(btrim(why)) NOT BETWEEN 1 AND 300)) OR
        (op<>'reject' AND why IS NOT NULL) THEN RETURN 'invalid'; END IF;
    LOCK TABLE peak.admin_users IN SHARE MODE;
    PERFORM 1 FROM peak.rollout WHERE singleton FOR SHARE;
    SELECT u.telegram_id INTO author FROM peak.sessions s JOIN peak.users u USING(user_id)
    WHERE s.token_hash=ticket AND s.revoked_at IS NULL AND s.expires_at>clock_timestamp() AND NOT u.blocked
    FOR SHARE OF s;
    IF author IS NULL THEN RETURN 'expired'; END IF;
    IF author IS DISTINCT FROM expected_actor OR NOT peak.is_owner(ticket) THEN RETURN 'denied'; END IF;
    SELECT * INTO p FROM peak.payout_requests WHERE id=item FOR UPDATE;
    IF NOT FOUND THEN RETURN 'missing'; END IF;
    SELECT telegram_id INTO tg FROM peak.users WHERE user_id=p.user_id;
    next_state:=CASE WHEN op='approve' AND p.state='pending' THEN 'approved'
                     WHEN op='reject' AND p.state IN ('pending','approved') THEN 'rejected'
                     WHEN op='credit' AND p.state='approved' THEN 'queued' END;
    IF p.state=expected AND next_state IS NOT NULL THEN
        INSERT INTO peak.payout_decisions(request,action,actor,reason) VALUES(item,op,author,why);
        UPDATE peak.payout_requests SET state=next_state,
            finished_at=CASE WHEN next_state='rejected' THEN clock_timestamp() END WHERE id=item;
        INSERT INTO peak.notifications(user_id,message,kind) VALUES(p.user_id,
            CASE op WHEN 'approve' THEN 'Заявка одобрена. Виртуальная выплата ещё не зачислена.'
                    WHEN 'reject' THEN 'Заявка на выплату отклонена. Причина — '||why
                    ELSE 'Виртуальная выплата передана на проверку и зачисление.' END,
            CASE WHEN op='reject' THEN 'warn' ELSE 'ok' END);
        outcome:='ok';
    END IF;
    INSERT INTO peak.admin_audit(actor,target,action,outcome,reason,requested,old_value,new_value)
    VALUES(author,tg,'payout_'||op,outcome,'pilot',item::text,p.state,CASE WHEN outcome='ok' THEN next_state ELSE p.state END);
    RETURN outcome;
END
$$;

-- Pilot sales must have both a successful create command and a wallet debit.
-- Account nominal sizes, grants, resets and demo accounts are never revenue.
CREATE VIEW peak.finance_events AS
    SELECT 'pilot'::text AS source,'purchase'::text AS kind,t.operation_id AS id,
           t.user_id,a.account_id,t.created_at AS at,-t.amount AS amount,'USD'::text AS currency,
           'paid'::text AS state,t.operation_id
    FROM peak.transactions t JOIN peak.trade_commands c ON c.user_id=t.user_id AND c.request_id=t.operation_id
    JOIN peak.accounts a ON a.user_id=c.user_id AND a.account_id=(c.result->>'account_id')::uuid
    WHERE t.kind='challenge' AND t.amount<0 AND c.payload->>'action'='create' AND c.result->>'ok'='true'
      AND a.plan<>'tour' AND NOT coalesce(a.progress->>'demo'='true',false)
      AND coalesce(a.progress->>'origin','') NOT IN ('gift','reset')
    UNION ALL
    SELECT 'pilot','payout',p.id,p.user_id,p.account_id,p.created_at,p.amount,'USD',p.state,p.operation_id
    FROM peak.payout_requests p
    UNION ALL
    SELECT 'confirmed',c.kind,c.id,c.user_id,c.account_id,c.confirmed_at,c.amount,c.currency,'paid',NULL
    FROM peak.confirmed_operations c JOIN peak.accounts a USING(user_id,account_id)
    WHERE a.plan<>'tour' AND NOT coalesce(a.progress->>'demo'='true',false)
      AND (c.kind='payout' OR coalesce(a.progress->>'origin','') NOT IN ('gift','reset'));
REVOKE ALL ON peak.finance_events FROM PUBLIC,peak_api,peak_engine;

CREATE FUNCTION peak.finance_report(ticket bytea,stream text,section text,since timestamptz,until_at timestamptz,
                                     target bigint,wanted text,skip_rows integer)
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
    WITH events AS MATERIALIZED (
        SELECT e.*,u.telegram_id FROM peak.finance_events e JOIN peak.users u USING(user_id)
        WHERE e.source=stream AND e.at>=since AND e.at<until_at
          AND (target IS NULL OR u.telegram_id=target) AND (SELECT peak.is_owner(ticket))
    ), daily AS (
        SELECT currency,(at AT TIME ZONE 'Europe/Moscow')::date AS day,
            coalesce(sum(amount) FILTER(WHERE kind='purchase'),0) AS sales,
            count(*) FILTER(WHERE kind='payout') AS requests,
            coalesce(sum(amount) FILTER(WHERE kind='payout' AND state='pending'),0) AS pending,
            coalesce(sum(amount) FILTER(WHERE kind='payout' AND state IN ('approved','queued')),0) AS approved,
            coalesce(sum(amount) FILTER(WHERE kind='payout' AND state='paid'),0) AS paid
        FROM events GROUP BY currency,day
    ), totals AS (
        SELECT currency,sum(sales) AS sales,sum(requests) AS requests,sum(pending) AS pending,
            sum(approved) AS approved,sum(paid) AS paid,
            jsonb_agg(jsonb_build_object('day',day,'sales',sales::text,'requests',requests,
                'pending',pending::text,'approved',approved::text,'paid',paid::text) ORDER BY day) AS days
        FROM daily GROUP BY currency
    ), selected AS (
        SELECT * FROM events WHERE kind=section AND (wanted IS NULL OR state=wanted)
    ), page AS (
        SELECT * FROM selected ORDER BY at DESC,id DESC,user_id LIMIT 25 OFFSET skip_rows
    )
    SELECT jsonb_build_object('total',(SELECT count(*) FROM selected),
        'summary',coalesce((SELECT jsonb_agg(jsonb_build_object('currency',currency,'sales',sales::text,
            'requests',requests,'pending',pending::text,'approved',approved::text,'paid',paid::text,
            'days',days) ORDER BY currency) FROM totals),'[]'::jsonb),
        'items',coalesce((SELECT jsonb_agg(jsonb_build_object('id',p.id,'at',p.at,'telegramId',p.telegram_id::text,
            'accountId',p.account_id,'plan',a.plan,'size',a.size::text,'state',p.state,
            'currency',p.currency,'amount',p.amount::text,'operation',p.operation_id)
            ORDER BY p.at DESC,p.id DESC,p.user_id)
            FROM page p JOIN peak.accounts a USING(user_id,account_id)),'[]'::jsonb))
$$;

CREATE FUNCTION peak.payout_card(ticket bytea,item uuid)
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
    SELECT jsonb_build_object('id',p.id,'at',p.created_at,'finished',p.finished_at,
        'telegramId',u.telegram_id::text,'accountId',p.account_id,'plan',a.plan,'size',a.size::text,
        'profit',p.profit::text,'share',p.share,'days',p.days,'amount',p.amount::text,'currency','USD',
        'state',p.state,'request',p.request_id,'operation',p.operation_id,
        'purchase',(SELECT jsonb_build_object('id',e.id,'at',e.at,'amount',e.amount::text)
            FROM peak.finance_events e WHERE e.source='pilot' AND e.kind='purchase'
              AND (e.user_id,e.account_id)=(p.user_id,p.account_id) ORDER BY e.at LIMIT 1),
        'balanceAfter',t.balance_after::text,'credit',t.amount::text,
        'reconciled',CASE WHEN p.state='paid' THEN coalesce(t.kind='payout' AND t.amount=p.amount
            AND l.account_id=p.account_id,false) END,
        'decisions',coalesce((SELECT jsonb_agg(jsonb_build_object('actor',d.actor::text,'at',d.at,
            'action',d.action,'reason',d.reason) ORDER BY d.at) FROM peak.payout_decisions d
            WHERE d.request=p.id),'[]'::jsonb))
    FROM peak.payout_requests p JOIN peak.users u USING(user_id) JOIN peak.accounts a USING(user_id,account_id)
    LEFT JOIN peak.transactions t ON (t.user_id,t.operation_id)=(p.user_id,p.operation_id)
    LEFT JOIN peak.payouts l ON (l.user_id,l.operation_id)=(p.user_id,p.operation_id)
    WHERE p.id=item AND (SELECT peak.is_owner(ticket))
$$;
REVOKE ALL ON FUNCTION peak.finance_report(bytea,text,text,timestamptz,timestamptz,bigint,text,integer),
    peak.payout_card(bytea,uuid),peak.finance_decide(bytea,bigint,uuid,text,text,text) FROM PUBLIC,peak_engine;
GRANT EXECUTE ON FUNCTION peak.finance_report(bytea,text,text,timestamptz,timestamptz,bigint,text,integer),
    peak.payout_card(bytea,uuid),peak.finance_decide(bytea,bigint,uuid,text,text,text) TO peak_api;
