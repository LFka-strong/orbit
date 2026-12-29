-- Owner operations are independent of trading commands. An authenticated retry returns the
-- original receipt, including after logout or after the wallet has changed again.
ALTER TABLE peak.users ADD COLUMN blocked boolean NOT NULL DEFAULT false;
ALTER TABLE peak.admin_audit ADD COLUMN request_id uuid, ADD COLUMN parameters jsonb, ADD COLUMN receipt jsonb;
CREATE UNIQUE INDEX admin_request ON peak.admin_audit(actor,request_id) WHERE request_id IS NOT NULL;

CREATE OR REPLACE FUNCTION peak.session_user(ticket bytea) RETURNS uuid
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
    SELECT s.user_id FROM peak.sessions s JOIN peak.users u USING(user_id)
    WHERE s.token_hash=ticket AND s.revoked_at IS NULL AND s.expires_at>now() AND NOT u.blocked
$$;

-- Serialize admission with a block. A new Telegram identity has no row yet.
CREATE OR REPLACE FUNCTION peak.admitted(tg bigint) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
    allowed boolean;
    locked boolean;
BEGIN
    SELECT mode='open' OR (mode='pilot' AND tg=ANY(pilot_ids)) INTO allowed
    FROM peak.rollout WHERE singleton FOR SHARE;
    IF NOT coalesce(allowed,false) THEN RETURN false; END IF;
    SELECT blocked INTO locked FROM peak.users WHERE telegram_id=tg FOR NO KEY UPDATE;
    RETURN NOT coalesce(locked,false);
END
$$;

-- Also enforce the block at session creation and command insertion, independently of the UI.
CREATE FUNCTION peak.check_blocked() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE locked boolean;
BEGIN
    SELECT blocked INTO locked FROM peak.users WHERE user_id=NEW.user_id FOR SHARE;
    IF locked THEN RAISE EXCEPTION 'blocked profile' USING ERRCODE='P0112'; END IF;
    RETURN NEW;
END
$$;
REVOKE ALL ON FUNCTION peak.check_blocked() FROM PUBLIC;
CREATE TRIGGER check_login BEFORE INSERT ON peak.sessions FOR EACH ROW EXECUTE FUNCTION peak.check_blocked();
CREATE TRIGGER check_submit BEFORE INSERT ON peak.trade_commands FOR EACH ROW EXECUTE FUNCTION peak.check_blocked();

CREATE FUNCTION peak.management_info(ticket bytea, target bigint)
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
    SELECT CASE WHEN peak.is_owner(ticket) THEN jsonb_build_object(
        'blocked',u.blocked,
        'protected',EXISTS(SELECT FROM peak.admin_users m WHERE m.user_id=u.user_id AND m.role='owner'),
        'sessions',(SELECT count(*) FROM peak.sessions s WHERE s.user_id=u.user_id
                    AND s.revoked_at IS NULL AND s.expires_at>now()),
        'pending',EXISTS(SELECT FROM peak.trade_commands c WHERE c.user_id=u.user_id AND c.result IS NULL),
        'accounts',coalesce((SELECT jsonb_object_agg(a.account_id,jsonb_build_object(
            'origin',a.progress->>'origin','resetTo',a.progress->>'resetTo',
            'positions',(SELECT count(*) FROM peak.positions p WHERE (p.user_id,p.account_id)=(a.user_id,a.account_id)),
            'orders',(SELECT count(*) FROM peak.orders o WHERE (o.user_id,o.account_id)=(a.user_id,a.account_id))
        )) FROM peak.accounts a WHERE a.user_id=u.user_id),'{}'::jsonb)
    ) ELSE jsonb_build_object('origins',coalesce((
        SELECT jsonb_object_agg(a.account_id,a.progress->>'origin') FROM peak.accounts a
        WHERE a.user_id=u.user_id AND a.progress ? 'origin'
    ),'{}'::jsonb)) END
    FROM peak.users u WHERE u.telegram_id=target AND (SELECT peak.can_inspect(ticket))
$$;

-- Private helper. Runs only inside the owner transaction under the engine's per-profile lock.
CREATE FUNCTION peak.issue_challenge(uid uuid, op text, args jsonb) RETURNS jsonb
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
DECLARE
    prior peak.accounts%ROWTYPE;
    aid uuid := gen_random_uuid();
    tariff text;
    nominal integer;
    level integer := 0;
    taken integer;
    capital numeric;
    at_ms bigint := floor(extract(epoch FROM clock_timestamp())*1000);
    started timestamptz := to_timestamp(at_ms/1000.0);
    snapshot jsonb;
    origin text := CASE WHEN op='reset' THEN 'reset' ELSE 'gift' END;
BEGIN
    IF EXISTS (SELECT FROM peak.trade_commands WHERE user_id=uid AND result IS NULL) THEN
        RETURN '{"outcome":"pending"}';
    END IF;
    IF op='reset' THEN
        SELECT * INTO prior FROM peak.accounts
        WHERE user_id=uid AND account_id=(args->>'account')::uuid FOR UPDATE;
        IF NOT FOUND THEN RETURN '{"outcome":"missing"}'; END IF;
        level:=(args->>'stage')::integer;
        IF prior.status NOT IN ('active','failed','closed') OR prior.progress ? 'resetTo'
           OR prior.stage IS DISTINCT FROM (args->>'expectedStage')::integer
           OR prior.status IS DISTINCT FROM args->>'expectedStatus'
           OR prior.progress->>'demo'='true' OR level IS NULL OR level NOT BETWEEN 0 AND prior.stage
        THEN RETURN '{"outcome":"conflict"}'; END IF;
        IF jsonb_array_length(prior.progress->'positions')>0 OR jsonb_array_length(prior.progress->'orders')>0
           OR EXISTS (SELECT FROM peak.positions WHERE user_id=uid AND account_id=prior.account_id)
           OR EXISTS (SELECT FROM peak.orders WHERE user_id=uid AND account_id=prior.account_id)
        THEN RETURN '{"outcome":"exposure"}'; END IF;
        tariff:=prior.plan;
        nominal:=prior.size;
    ELSE
        tariff:=args->>'plan';
        nominal:=(args->>'size')::integer;
    END IF;
    IF tariff IS NULL OR tariff NOT IN ('base','fast','turbo') OR nominal IS NULL
       OR nominal NOT IN (5000,10000,25000,50000,100000,200000)
       OR (tariff='turbo' AND nominal>25000)
       OR level > (CASE tariff WHEN 'base' THEN 2 WHEN 'fast' THEN 1 ELSE 0 END)
    THEN RETURN '{"outcome":"invalid"}'; END IF;

    SELECT count(*),coalesce(sum(size),0) INTO taken,capital FROM peak.accounts
    WHERE user_id=uid AND status='active' AND plan<>'tour' AND account_id IS DISTINCT FROM prior.account_id;
    IF taken>=4 OR capital+nominal>400000 THEN RETURN '{"outcome":"limit"}'; END IF;

    IF op='reset' THEN
        -- Never erase trades, equity, payouts, failed status or certificates from the previous attempt.
        UPDATE peak.accounts SET live_risk=NULL,
            status=CASE WHEN status='active' THEN 'closed' ELSE status END,
            progress=progress || jsonb_build_object('resetTo',aid) ||
                CASE WHEN status='active' THEN jsonb_build_object(
                    'status','closed','closed',at_ms,'reason','Сброс этапа') ELSE '{}'::jsonb END
        WHERE user_id=uid AND account_id=prior.account_id;
    END IF;

    -- Initial flat account, same fields as createAccount in src/core.js. The first cycle
    -- supplies the exchange clock. No synthetic deposit or zero-value wallet transaction.
    snapshot:=jsonb_build_object(
        'id',aid,'plan',tariff,'size',nominal,'stage',level,'status','active','origin',origin,
        'bal',nominal,'equity',nominal,'dayStart',nominal,'hwm',nominal,'days',0,'banked',0,
        'paused',false,'warned','','shield',coalesce((prior.progress->>'shield')::boolean,false),
        'shieldUsed',false,'boost',coalesce((prior.progress->>'boost')::boolean,false),
        'demo',false,'tour',NULL,'ends',0,'positions','[]'::jsonb,'orders','[]'::jsonb,
        'hist','[]'::jsonb,'daily','{}'::jsonb,'period','{}'::jsonb,'created',at_ms,
        'clock',0,'equitySince',at_ms,'curve',jsonb_build_array(jsonb_build_array(at_ms,0)),
        'balanceLog',jsonb_build_array(jsonb_build_array(at_ms,nominal))
    );
    INSERT INTO peak.accounts(user_id,account_id,plan,size,balance,stage,created_at,progress)
    VALUES(uid,aid,tariff,nominal,nominal,level,started,snapshot);
    INSERT INTO peak.balance_history(user_id,account_id,recorded_at,balance) VALUES(uid,aid,started,nominal);
    INSERT INTO peak.equity_history(user_id,account_id,recorded_at,equity) VALUES(uid,aid,started,nominal);
    INSERT INTO peak.notifications(user_id,message,kind) VALUES(uid,
        (CASE WHEN op='reset' THEN 'Этап сброшен. Новый счёт ' ELSE 'Бесплатный челлендж ' END) ||
         left(aid::text,8) || ' · $' || nominal,'ok');
    RETURN jsonb_build_object('outcome','ok','account',aid,
        'before',CASE WHEN op='reset' THEN prior.account_id::text || ' · ' || prior.status || ' · ' || (prior.stage+1) END,
        'after',aid::text || ' · ' || tariff || ' $' || nominal || ' · ' || (level+1));
END
$$;
REVOKE ALL ON FUNCTION peak.issue_challenge(uuid,text,jsonb) FROM PUBLIC,peak_api,peak_engine;

CREATE FUNCTION peak.manage_profile(ticket bytea, expected_actor bigint, target bigint, rid uuid,
                                    op text, why text, args jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
    actor_id bigint;
    uid uuid;
    locked boolean;
    previous peak.admin_audit%ROWTYPE;
    reply jsonb;
    amount numeric;
    balance_before numeric;
    balance_after numeric;
    session_count integer;
    prior_context text := current_setting('peak.user_id',true);
BEGIN
    IF op IS NULL OR op NOT IN ('block','unblock','logout','gift','reset','adjust')
       OR why IS NULL OR why NOT IN ('security','request','rules','correction','compensation','promotion','testing')
       OR target IS NULL OR target<1 OR rid IS NULL OR args IS NULL
    THEN RETURN '{"outcome":"invalid"}'; END IF;

    LOCK TABLE peak.admin_users IN SHARE MODE;
    PERFORM 1 FROM peak.rollout WHERE singleton FOR SHARE;
    SELECT u.telegram_id INTO actor_id FROM peak.sessions s JOIN peak.users u USING(user_id)
    WHERE s.token_hash=ticket AND s.revoked_at IS NULL AND s.expires_at>clock_timestamp() AND NOT u.blocked
    FOR SHARE OF s;
    IF actor_id IS NULL THEN RETURN '{"outcome":"expired"}'; END IF;
    IF actor_id IS DISTINCT FROM expected_actor OR NOT peak.is_owner(ticket) THEN
        INSERT INTO peak.admin_audit(actor,target,action,outcome,reason) VALUES(actor_id,target,op,'denied',why);
        RETURN '{"outcome":"denied"}';
    END IF;
    PERFORM pg_advisory_xact_lock(hashtextextended(rid::text,112));
    SELECT * INTO previous FROM peak.admin_audit a WHERE a.actor=actor_id AND a.request_id=rid;
    IF FOUND THEN
        IF (previous.target,previous.action,previous.reason,previous.parameters)
            IS DISTINCT FROM (target,op,why,args) THEN RETURN '{"outcome":"conflict"}'; END IF;
        RETURN previous.receipt;
    END IF;

    SELECT user_id,blocked INTO uid,locked FROM peak.users WHERE telegram_id=target FOR NO KEY UPDATE;
    IF uid IS NULL THEN reply:='{"outcome":"missing"}';
    ELSIF op IN ('block','logout') AND EXISTS (
        SELECT FROM peak.admin_users m WHERE m.user_id=uid AND m.role='owner'
    ) THEN reply:='{"outcome":"protected"}';
    ELSIF op IN ('block','unblock','logout') THEN
        IF op<>'logout' AND locked=(op='block') THEN
            reply:='{"outcome":"conflict"}';
        ELSE
            IF op<>'logout' THEN UPDATE peak.users SET blocked=(op='block') WHERE user_id=uid; END IF;
            IF op<>'unblock' THEN
                UPDATE peak.sessions SET revoked_at=clock_timestamp()
                WHERE user_id=uid AND revoked_at IS NULL AND expires_at>clock_timestamp();
                GET DIAGNOSTICS session_count=ROW_COUNT;
            END IF;
            reply:=jsonb_build_object('outcome','ok','sessions',coalesce(session_count,0),
                'before',CASE op WHEN 'logout' THEN session_count::text WHEN 'block' THEN 'active' ELSE 'blocked' END,
                'after',CASE op WHEN 'logout' THEN '0' WHEN 'block' THEN 'blocked' ELSE 'active' END);
        END IF;
    ELSE
        -- The engine takes this lock before reading the portfolio and wallet, even for an empty account list.
        PERFORM pg_advisory_xact_lock(hashtextextended(uid::text,113));
        IF op='adjust' THEN
            SELECT balance INTO balance_before FROM peak.wallets WHERE user_id=uid FOR UPDATE;
            amount:=(args->>'amount')::numeric;
            IF amount IS NULL OR amount=0 OR abs(amount)>999999999.99999999 OR amount<>round(amount,8) THEN
                reply:='{"outcome":"invalid"}';
            ELSIF balance_before IS DISTINCT FROM (args->>'expectedBalance')::numeric THEN
                reply:='{"outcome":"conflict"}';
            ELSIF balance_before+amount<0 THEN reply:='{"outcome":"insufficient"}';
            ELSE
                PERFORM set_config('peak.user_id',uid::text,true);
                balance_after:=peak.post_entry(gen_random_uuid(),'adjustment',amount::peak.money);
                PERFORM set_config('peak.user_id',coalesce(prior_context,''),true);
                reply:=jsonb_build_object('outcome','ok','amount',amount::text,
                    'before',balance_before::text,'after',balance_after::text);
            END IF;
        ELSE
            reply:=peak.issue_challenge(uid,op,args);
        END IF;
    END IF;
    INSERT INTO peak.admin_audit(actor,target,action,outcome,reason,old_value,new_value,requested,
                                 request_id,parameters,receipt)
    VALUES(actor_id,target,op,reply->>'outcome',why,reply->>'before',reply->>'after',
        CASE op WHEN 'adjust' THEN amount::text WHEN 'reset' THEN ((args->>'account')::uuid)::text
             WHEN 'gift' THEN (args->>'size')::integer::text END,rid,args,reply);
    RETURN reply;
END
$$;
REVOKE ALL ON FUNCTION peak.management_info(bytea,bigint),
    peak.manage_profile(bytea,bigint,bigint,uuid,text,text,jsonb) FROM PUBLIC,peak_engine;
GRANT EXECUTE ON FUNCTION peak.management_info(bytea,bigint),
    peak.manage_profile(bytea,bigint,bigint,uuid,text,text,jsonb) TO peak_api;
