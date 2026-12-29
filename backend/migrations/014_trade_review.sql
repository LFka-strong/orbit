-- Append one small work item per journal row. The engine never compares trades.
CREATE TABLE peak.review_pending (
    seq bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    user_id uuid NOT NULL, account_id uuid NOT NULL, trade_id uuid NOT NULL
);
CREATE FUNCTION peak.queue_review() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
BEGIN
    INSERT INTO peak.review_pending(user_id,account_id,trade_id)
    VALUES(NEW.user_id,NEW.account_id,NEW.id);
    RETURN NULL;
END
$$;
REVOKE ALL ON FUNCTION peak.queue_review() FROM PUBLIC;
CREATE TRIGGER review_closed AFTER INSERT ON peak.trades
    FOR EACH ROW EXECUTE FUNCTION peak.queue_review();
INSERT INTO peak.review_pending(user_id,account_id,trade_id)
SELECT user_id,account_id,id FROM peak.trades ORDER BY closed_at,id;

-- The journal predates position IDs. The engine nets entries of the same side.
CREATE INDEX review_sources ON peak.trades(user_id,account_id,opened_at,symbol,side);
CREATE TABLE peak.review_positions (
    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    user_id uuid NOT NULL, account_id uuid NOT NULL, symbol text NOT NULL, side smallint NOT NULL,
    opened_at timestamptz NOT NULL, closed_at timestamptz NOT NULL,
    qty numeric NOT NULL, entry_price numeric NOT NULL, exit_price numeric NOT NULL,
    net numeric NOT NULL, fills integer NOT NULL,
    UNIQUE(user_id,account_id,opened_at,symbol,side)
);
CREATE INDEX review_candidates ON peak.review_positions(symbol,opened_at);
CREATE TABLE peak.review_signals (
    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    kind text NOT NULL CHECK(kind IN ('short','match','opposite','copy')),
    first_id bigint NOT NULL REFERENCES peak.review_positions,
    second_id bigint REFERENCES peak.review_positions,
    evidence bigint[] NOT NULL,
    state text NOT NULL DEFAULT 'new' CHECK(state IN ('new','checking','dismissed','confirmed')),
    revision integer NOT NULL DEFAULT 0
);
CREATE UNIQUE INDEX review_once ON peak.review_signals(first_id,coalesce(second_id,0));
CREATE INDEX review_by_state ON peak.review_signals(state,id DESC);
CREATE TABLE peak.review_history (
    signal bigint NOT NULL REFERENCES peak.review_signals,
    revision integer NOT NULL, actor bigint NOT NULL, decided_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    prior text NOT NULL, state text NOT NULL, note text NOT NULL,
    PRIMARY KEY(signal,revision)
);
REVOKE ALL ON peak.review_pending,peak.review_positions,peak.review_signals,peak.review_history
    FROM PUBLIC,peak_api,peak_engine;

-- Canonical order by profile. Remember disjoint matches for the same two
-- profiles, even across instruments. Never count multiple accounts at the
-- same instant as independent repetitions.
CREATE TABLE peak.review_matches (
    uid_a uuid NOT NULL, uid_b uuid NOT NULL, at_a timestamptz NOT NULL, at_b timestamptz NOT NULL,
    pos_a bigint NOT NULL, pos_b bigint NOT NULL,
    PRIMARY KEY(uid_a,uid_b,at_a,pos_a,pos_b)
);
REVOKE ALL ON peak.review_matches FROM PUBLIC,peak_api,peak_engine;

CREATE FUNCTION peak.compare_review(p peak.review_positions) RETURNS void
LANGUAGE plpgsql SET search_path=pg_catalog AS $$
DECLARE
    other peak.review_positions;
    a peak.review_positions;
    b peak.review_positions;
    prior peak.review_matches;
    witness bigint[];
    tag text;
    first_time timestamptz;
    second_time timestamptz;
BEGIN
    IF p.closed_at-p.opened_at<=interval '10 seconds' THEN
        INSERT INTO peak.review_signals(kind,first_id,evidence) VALUES('short',p.id,ARRAY[p.id]);
    END IF;
    FOR other IN
        SELECT * FROM peak.review_positions q
        WHERE q.symbol=p.symbol AND q.id<>p.id
          AND (q.user_id<>p.user_id OR (q.account_id<>p.account_id AND q.side<>p.side))
          AND q.opened_at BETWEEN p.opened_at-interval '5 seconds' AND p.opened_at+interval '5 seconds'
          AND abs(extract(epoch FROM q.closed_at-p.closed_at))<=5
          AND abs(q.entry_price-p.entry_price)<=greatest(q.entry_price,p.entry_price)*0.001
          AND abs(q.exit_price-p.exit_price)<=greatest(q.exit_price,p.exit_price)*0.001
          AND abs(q.qty-p.qty)<=greatest(q.qty,p.qty)*0.10
    LOOP
        IF (p.user_id,p.id)<(other.user_id,other.id) THEN a:=p; b:=other;
        ELSE a:=other; b:=p; END IF;
        witness:=ARRAY[a.id,b.id];
        tag:='opposite';
        IF a.side=b.side THEN
            tag:='match';
            FOR prior IN
                SELECT * FROM peak.review_matches m
                WHERE m.uid_a=a.user_id AND m.uid_b=b.user_id
                  AND m.at_a BETWEEN a.opened_at-interval '24 hours' AND a.opened_at+interval '24 hours'
                  AND m.at_a<>a.opened_at AND m.at_b<>b.opened_at
                ORDER BY m.at_a,m.pos_a,m.pos_b
            LOOP
                IF tag='match' AND (cardinality(witness)=2 OR
                    prior.at_a-least(first_time,a.opened_at)>interval '24 hours') THEN
                    first_time:=prior.at_a;
                    second_time:=prior.at_b;
                    witness:=ARRAY[a.id,b.id,prior.pos_a,prior.pos_b];
                ELSIF prior.at_a<>first_time AND prior.at_b<>second_time THEN
                    witness:=witness||ARRAY[prior.pos_a,prior.pos_b];
                    tag:='copy';
                    EXIT;
                END IF;
            END LOOP;
            INSERT INTO peak.review_matches VALUES(a.user_id,b.user_id,a.opened_at,b.opened_at,a.id,b.id);
        END IF;
        INSERT INTO peak.review_signals(kind,first_id,second_id,evidence)
        VALUES(tag,a.id,b.id,CASE WHEN tag='copy' THEN witness ELSE ARRAY[a.id,b.id] END);
    END LOOP;
END
$$;
REVOKE ALL ON FUNCTION peak.compare_review(peak.review_positions) FROM PUBLIC;

CREATE FUNCTION peak.scan_reviews() RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE
    t record;
    p peak.review_positions;
    processed integer:=0;
BEGIN
    IF NOT pg_try_advisory_xact_lock(9156115) THEN RETURN 0; END IF;
    FOR t IN
        WITH batch AS MATERIALIZED (SELECT * FROM peak.review_pending ORDER BY seq LIMIT 32)
        SELECT b.seq,j.* FROM batch b JOIN peak.trades j
          ON (j.user_id,j.account_id,j.id)=(b.user_id,b.account_id,b.trade_id)
        ORDER BY b.seq
    LOOP
        DELETE FROM peak.review_pending WHERE seq=t.seq;
        processed:=processed+1;
        -- A later final close will enqueue the position again.
        IF EXISTS(SELECT FROM peak.positions x WHERE (x.user_id,x.account_id,x.opened_at,x.symbol,x.side)
                   =(t.user_id,t.account_id,t.opened_at,t.symbol,t.side)) THEN CONTINUE; END IF;
        INSERT INTO peak.review_positions(user_id,account_id,symbol,side,opened_at,closed_at,
                                          qty,entry_price,exit_price,net,fills)
        SELECT user_id,account_id,symbol,side,opened_at,max(closed_at),sum(quantity),
               sum(entry_price*quantity)/sum(quantity),sum(exit_price*quantity)/sum(quantity),sum(net),count(*)
        FROM peak.trades j WHERE (j.user_id,j.account_id,j.opened_at,j.symbol,j.side)
                           =(t.user_id,t.account_id,t.opened_at,t.symbol,t.side)
        GROUP BY user_id,account_id,symbol,side,opened_at
        ON CONFLICT DO NOTHING RETURNING * INTO p;
        IF FOUND THEN PERFORM peak.compare_review(p); END IF;
    END LOOP;
    RETURN processed;
END
$$;

CREATE FUNCTION peak.review_list(ticket bytea, wanted text, category text, skip_rows integer)
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
    WITH hits AS (
        SELECT s.id,s.kind,s.state,s.created_at,s.first_id,s.second_id
        FROM peak.review_signals s
        WHERE (wanted IS NULL OR state=wanted) AND (category IS NULL OR kind=category)
    ), page AS (SELECT * FROM hits ORDER BY id DESC LIMIT 25 OFFSET skip_rows)
    SELECT CASE WHEN peak.can_inspect(ticket) THEN jsonb_build_object(
        'pending',EXISTS(SELECT FROM peak.review_pending),
        'total',(SELECT count(*) FROM hits),
        'items',coalesce((SELECT jsonb_agg(jsonb_build_object('id',s.id::text,'kind',s.kind,
            'state',s.state,'at',s.created_at,'pair',a.symbol,'first',u.telegram_id::text,
            'second',v.telegram_id::text,'closed',a.closed_at) ORDER BY s.id DESC)
            FROM page s JOIN peak.review_positions a ON a.id=s.first_id JOIN peak.users u ON u.user_id=a.user_id
            LEFT JOIN peak.review_positions b ON b.id=s.second_id LEFT JOIN peak.users v ON v.user_id=b.user_id
        ),'[]'::jsonb)) END
$$;

CREATE FUNCTION peak.review_card(ticket bytea, item bigint)
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
    SELECT jsonb_build_object('id',s.id::text,'kind',s.kind,'state',s.state,'at',s.created_at,
        'revision',s.revision,'positions',(
            SELECT jsonb_agg(jsonb_build_object('source',p.id::text,'telegramId',u.telegram_id::text,
                'accountId',p.account_id,'pair',p.symbol,'side',p.side,'opened',p.opened_at,
                'closed',p.closed_at,'quantity',p.qty::text,'entry',p.entry_price::text,
                'exit',p.exit_price::text,'net',p.net::text,'fills',p.fills) ORDER BY e.n)
            FROM unnest(s.evidence) WITH ORDINALITY AS e(ref,n)
            JOIN peak.review_positions p ON p.id=e.ref JOIN peak.users u USING(user_id)
        ),'history',coalesce((
            SELECT jsonb_agg(jsonb_build_object('actor',h.actor::text,'at',h.decided_at,
                'before',h.prior,'state',h.state,'comment',h.note) ORDER BY h.revision DESC)
            FROM peak.review_history h WHERE h.signal=s.id
        ),'[]'::jsonb))
    FROM peak.review_signals s WHERE s.id=item AND (SELECT peak.can_inspect(ticket))
$$;

-- Use the same activity representation as #106, restricted to this position.
CREATE FUNCTION peak.review_journal(ticket bytea,target bigint,source_id bigint,skip_rows integer)
RETURNS TABLE(account_id uuid, symbol text, side smallint, quantity numeric, entry_price numeric,
              exit_price numeric, opened_at timestamptz, closed_at timestamptz, net numeric,
              initial_qty numeric, initial_entry numeric, matches bigint)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
    SELECT j.account_id,j.symbol,j.side,j.quantity,j.entry_price,j.exit_price,j.opened_at,j.closed_at,
           j.net,(j.details->>'initialQty')::numeric,(j.details->>'initialEntry')::numeric,count(*) OVER ()
    FROM peak.review_positions p JOIN peak.users u ON u.user_id=p.user_id
    JOIN peak.trades j ON (j.user_id,j.account_id,j.opened_at,j.symbol,j.side)
                        =(p.user_id,p.account_id,p.opened_at,p.symbol,p.side)
    WHERE (SELECT peak.can_inspect(ticket)) AND p.id=source_id AND u.telegram_id=target
    ORDER BY j.closed_at DESC,j.id DESC LIMIT 25 OFFSET skip_rows
$$;

CREATE FUNCTION peak.decide_review(ticket bytea,expected_actor bigint,item bigint,
                                   expected_revision integer,decision text,commentary text)
RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE
    author bigint;
    s peak.review_signals;
    result text;
BEGIN
    LOCK TABLE peak.admin_users IN SHARE MODE;
    SELECT u.telegram_id INTO author FROM peak.sessions x JOIN peak.users u USING(user_id)
    WHERE x.token_hash=ticket AND x.revoked_at IS NULL AND x.expires_at>clock_timestamp()
      AND NOT u.blocked FOR SHARE OF x;
    IF author IS NULL THEN RETURN 'expired'; END IF;
    IF author IS DISTINCT FROM expected_actor OR NOT peak.admitted(author) OR NOT peak.is_owner(ticket)
        THEN RETURN 'denied'; END IF;
    IF decision IS NULL OR decision NOT IN ('checking','dismissed','confirmed')
       OR commentary IS NULL OR length(btrim(commentary))<1 OR length(commentary)>500
       THEN RETURN 'invalid'; END IF;
    SELECT * INTO s FROM peak.review_signals WHERE id=item FOR UPDATE;
    IF NOT FOUND THEN RETURN 'missing'; END IF;
    result:='conflict';
    IF s.revision=expected_revision THEN
        UPDATE peak.review_signals SET state=decision,revision=revision+1 WHERE id=item;
        INSERT INTO peak.review_history(signal,revision,actor,prior,state,note)
        VALUES(item,s.revision+1,author,s.state,decision,btrim(commentary));
        result:='ok';
    END IF;
    INSERT INTO peak.admin_audit(actor,target,action,outcome,reason,requested,old_value,new_value)
    SELECT DISTINCT author,u.telegram_id,'review',result,'manual','#'||item,s.state,
           CASE WHEN result='ok' THEN decision ELSE s.state END
    FROM peak.review_positions p JOIN peak.users u USING(user_id) WHERE p.id=ANY(s.evidence);
    RETURN result;
END
$$;
REVOKE ALL ON FUNCTION peak.scan_reviews(),peak.review_list(bytea,text,text,integer),
    peak.review_card(bytea,bigint),peak.review_journal(bytea,bigint,bigint,integer),
    peak.decide_review(bytea,bigint,bigint,integer,text,text) FROM PUBLIC,peak_engine;
GRANT EXECUTE ON FUNCTION peak.scan_reviews(),peak.review_list(bytea,text,text,integer),
    peak.review_card(bytea,bigint),peak.review_journal(bytea,bigint,bigint,integer),
    peak.decide_review(bytea,bigint,bigint,integer,text,text) TO peak_api;
