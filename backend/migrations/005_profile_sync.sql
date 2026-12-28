ALTER TABLE peak.user_settings ADD COLUMN revision bigint NOT NULL DEFAULT 0;
ALTER TABLE peak.certificates ADD COLUMN amount peak.money;
ALTER TABLE peak.notifications ADD COLUMN kind text NOT NULL DEFAULT 'info';

INSERT INTO peak.user_settings(user_id) SELECT user_id FROM peak.users ON CONFLICT DO NOTHING;

-- Revisions commit with the corresponding account/ledger writes. Multiple updates
-- in one transaction may skip numbers. A client never needs intermediate values.
CREATE TABLE peak.sync_versions (
    user_id uuid PRIMARY KEY REFERENCES peak.users,
    revision bigint NOT NULL DEFAULT 0,
    history_revision bigint NOT NULL DEFAULT 0
);
INSERT INTO peak.sync_versions(user_id) SELECT user_id FROM peak.users;
ALTER TABLE peak.sync_versions ENABLE ROW LEVEL SECURITY;
CREATE POLICY own_versions ON peak.sync_versions TO peak_api
    USING (user_id = nullif(current_setting('peak.user_id', true), '')::uuid);
GRANT SELECT ON peak.sync_versions TO peak_api;

CREATE FUNCTION peak.touch_profile() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
    history_change integer := CASE WHEN TG_TABLE_NAME IN ('trades','balance_history') THEN 1 ELSE 0 END;
BEGIN
    INSERT INTO peak.sync_versions AS v(user_id, revision, history_revision)
        VALUES (NEW.user_id, 1, history_change)
    ON CONFLICT (user_id) DO UPDATE SET revision=v.revision+1,
        history_revision=v.history_revision+history_change;
    RETURN NULL;
END
$$;
REVOKE ALL ON FUNCTION peak.touch_profile() FROM PUBLIC;
DO $$
DECLARE rel text;
BEGIN
    FOREACH rel IN ARRAY ARRAY['users','user_settings','wallets','accounts','trades','balance_history',
            'notifications','certificates','payouts','equity_history','daily_stats'] LOOP
        EXECUTE format('CREATE TRIGGER sync_profile AFTER INSERT OR UPDATE ON peak.%I
                        FOR EACH ROW EXECUTE FUNCTION peak.touch_profile()', rel);
    END LOOP;
END
$$;
