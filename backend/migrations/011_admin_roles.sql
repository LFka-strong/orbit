-- Existing reviewers keep read access. Ownership is provisioned explicitly, never by order of login.
ALTER TABLE peak.admin_users ADD COLUMN role text NOT NULL DEFAULT 'admin'
    CHECK (role IN ('owner','admin','support'));
REVOKE EXECUTE ON FUNCTION peak.post_entry(uuid,text,peak.money) FROM peak_api;

CREATE TABLE peak.admin_audit (
    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    occurred_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    actor bigint,  -- NULL denotes an operation by the database owner
    target bigint NOT NULL,
    action text NOT NULL,
    outcome text NOT NULL,
    reason text NOT NULL,
    requested text,
    old_value text,
    new_value text
);
CREATE INDEX ON peak.admin_audit(actor,id DESC);
CREATE INDEX ON peak.admin_audit(target,id DESC);
REVOKE ALL ON peak.admin_audit FROM PUBLIC,peak_api,peak_engine;

INSERT INTO peak.admin_audit(target,action,outcome,reason,old_value,new_value)
SELECT u.telegram_id,'migration','ok','legacy','viewer','admin'
FROM peak.admin_users m JOIN peak.users u USING(user_id);

CREATE FUNCTION peak.admin_role(ticket bytea) RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
    SELECT m.role FROM peak.admin_users m JOIN peak.users u USING(user_id)
    CROSS JOIN peak.rollout r
    WHERE m.user_id=peak.session_user(ticket)
      AND (r.mode='open' OR (r.mode='pilot' AND u.telegram_id=ANY(r.pilot_ids)))
$$;

CREATE OR REPLACE FUNCTION peak.can_inspect(ticket bytea) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
    SELECT coalesce(peak.admin_role(ticket) IN ('admin','owner'),false)
$$;

CREATE FUNCTION peak.is_owner(ticket bytea) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
    SELECT coalesce(peak.admin_role(ticket)='owner',false)
$$;

CREATE FUNCTION peak.guard_last_owner() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
    IF OLD.role='owner' AND (TG_OP='DELETE' OR NEW.role<>'owner')
       AND NOT EXISTS (SELECT FROM peak.admin_users WHERE role='owner' AND user_id<>OLD.user_id)
    THEN RAISE EXCEPTION 'last owner' USING ERRCODE='23514'; END IF;
    IF TG_OP='DELETE' THEN RETURN OLD; END IF;
    RETURN NEW;
END
$$;
CREATE TRIGGER keep_owner BEFORE UPDATE OR DELETE ON peak.admin_users
FOR EACH ROW EXECUTE FUNCTION peak.guard_last_owner();

-- One-time operation for the database owner only. No application role receives EXECUTE.
CREATE FUNCTION peak.bootstrap_owner(target bigint) RETURNS void
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
DECLARE
    uid uuid;
    prior text;
BEGIN
    LOCK TABLE peak.admin_users IN SHARE ROW EXCLUSIVE MODE;
    IF EXISTS (SELECT FROM peak.admin_users WHERE role='owner') THEN
        RAISE EXCEPTION 'owner already provisioned';
    END IF;
    SELECT user_id INTO STRICT uid FROM peak.users WHERE telegram_id=target;
    IF NOT peak.admitted(target) THEN RAISE EXCEPTION 'profile not admitted'; END IF;
    SELECT role INTO prior FROM peak.admin_users WHERE user_id=uid;
    INSERT INTO peak.admin_users(user_id,role) VALUES(uid,'owner')
        ON CONFLICT (user_id) DO UPDATE SET role='owner';
    INSERT INTO peak.admin_audit(target,action,outcome,reason,old_value,new_value)
    VALUES(target,'bootstrap','ok','setup',prior,'owner');
END
$$;

-- Support receives an exact match and only the fields needed to identify the account.
CREATE FUNCTION peak.support_case(ticket bytea, target bigint) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
    SELECT jsonb_build_object('telegramId',u.telegram_id::text,
        'name',coalesce(nullif(s.preferences->>'name',''),u.display_name),
        'accounts',coalesce((
            SELECT jsonb_agg(jsonb_build_object('ref',left(a.account_id::text,8),'plan',a.plan,
                'stage',a.stage,'status',a.status,'demo',coalesce(a.progress->>'demo'='true',false))
                ORDER BY a.created_at DESC)
            FROM peak.accounts a WHERE a.user_id=u.user_id
        ),'[]'::jsonb))
    FROM peak.users u LEFT JOIN peak.user_settings s USING(user_id)
    WHERE u.telegram_id=target AND (SELECT peak.admin_role(ticket)) IS NOT NULL
$$;

CREATE FUNCTION peak.staff(ticket bytea, target bigint) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
    SELECT jsonb_agg(jsonb_build_object('telegramId',u.telegram_id::text,
        'name',coalesce(nullif(s.preferences->>'name',''),u.display_name),'role',coalesce(m.role,'none'))
        ORDER BY m.role='owner' DESC,u.telegram_id)
    FROM peak.users u LEFT JOIN peak.admin_users m USING(user_id)
    LEFT JOIN peak.user_settings s USING(user_id)
    WHERE (SELECT peak.is_owner(ticket))
      AND CASE WHEN target IS NULL THEN m.user_id IS NOT NULL ELSE u.telegram_id=target END
$$;

-- Check the session after serializing role edits. Persist refusals without raising/rolling back.
CREATE FUNCTION peak.change_role(ticket bytea, expected_actor bigint, target bigint,
                                 expected text, desired text, why text) RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
    actor_id bigint;
    uid uuid;
    prior text;
    verdict text;
    operation text;
BEGIN
    IF desired IS NULL OR desired NOT IN ('owner','admin','support','none')
       OR why IS NULL OR why NOT IN ('duties','temporary','review','departure','security')
       OR target IS NULL OR target<1 THEN RETURN 'invalid'; END IF;
    LOCK TABLE peak.admin_users IN SHARE ROW EXCLUSIVE MODE;
    SELECT u.telegram_id INTO actor_id FROM peak.sessions s JOIN peak.users u USING(user_id)
    WHERE s.token_hash=ticket AND s.revoked_at IS NULL AND s.expires_at>clock_timestamp() FOR SHARE OF s;
    IF actor_id IS NULL THEN RETURN 'expired'; END IF;
    IF actor_id IS DISTINCT FROM expected_actor OR NOT peak.admitted(actor_id) OR NOT peak.is_owner(ticket) THEN
        verdict:='denied';
    ELSE
        SELECT u.user_id,m.role INTO uid,prior FROM peak.users u LEFT JOIN peak.admin_users m USING(user_id)
            WHERE u.telegram_id=target;
        IF uid IS NULL THEN verdict:='missing';
        ELSIF prior='owner' AND desired<>'owner' AND NOT EXISTS (
            SELECT FROM peak.admin_users WHERE role='owner' AND user_id<>uid
        ) THEN verdict:='last_owner';
        ELSIF actor_id=target THEN verdict:='self';
        ELSIF coalesce(prior,'none') IS DISTINCT FROM expected OR expected=desired THEN verdict:='conflict';
        ELSE
            IF desired='none' THEN
                DELETE FROM peak.admin_users WHERE user_id=uid;
            ELSE
                INSERT INTO peak.admin_users(user_id,role) VALUES(uid,desired)
                ON CONFLICT (user_id) DO UPDATE SET role=excluded.role;
            END IF;
            verdict:='ok';
        END IF;
    END IF;
    operation:=CASE WHEN desired='none' THEN 'revoke' WHEN expected='none' THEN 'grant' ELSE 'change' END;
    INSERT INTO peak.admin_audit(actor,target,action,outcome,reason,requested,old_value,new_value)
    VALUES(actor_id,target,operation,verdict,why,desired,prior,CASE WHEN verdict='ok' THEN nullif(desired,'none') ELSE prior END);
    RETURN verdict;
END
$$;

CREATE FUNCTION peak.audit_log(ticket bytea, by_actor bigint, for_user bigint, operation text,
                               since timestamptz, until_at timestamptz, skip_rows integer)
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
    WITH log AS (
        SELECT * FROM peak.admin_audit
        WHERE (SELECT peak.is_owner(ticket))
          AND (by_actor IS NULL OR actor=by_actor) AND (for_user IS NULL OR target=for_user)
          AND (operation IS NULL OR action=operation)
          AND (since IS NULL OR occurred_at>=since) AND (until_at IS NULL OR occurred_at<until_at)
    ), page AS (SELECT * FROM log ORDER BY id DESC LIMIT 25 OFFSET skip_rows)
    SELECT jsonb_build_object('total',(SELECT count(*) FROM log),'items',coalesce((
        SELECT jsonb_agg(jsonb_build_object('at',occurred_at,'actor',actor::text,'target',target::text,
            'action',action,'outcome',outcome,'reason',reason,'requested',requested,'before',old_value,'after',new_value)
            ORDER BY id DESC) FROM page
    ),'[]'::jsonb))
$$;

REVOKE ALL ON FUNCTION peak.bootstrap_owner(bigint),peak.guard_last_owner() FROM PUBLIC,peak_api,peak_engine;
REVOKE ALL ON FUNCTION peak.admin_role(bytea),peak.is_owner(bytea),peak.support_case(bytea,bigint),
    peak.staff(bytea,bigint),peak.change_role(bytea,bigint,bigint,text,text,text),
    peak.audit_log(bytea,bigint,bigint,text,timestamptz,timestamptz,integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION peak.admin_role(bytea),peak.is_owner(bytea),peak.support_case(bytea,bigint),
    peak.staff(bytea,bigint),peak.change_role(bytea,bigint,bigint,text,text,text),
    peak.audit_log(bytea,bigint,bigint,text,timestamptz,timestamptz,integer) TO peak_api;
