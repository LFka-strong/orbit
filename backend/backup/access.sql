-- Run once as the administrator of the dedicated PeakFunded cluster.
-- BYPASSRLS must see every user's rows. Grant no writes or role memberships.
CREATE ROLE peak_backup LOGIN BYPASSRLS;
SELECT format('GRANT CONNECT ON DATABASE %I TO peak_backup', current_database()) \gexec
GRANT USAGE ON SCHEMA peak TO peak_backup;
GRANT SELECT ON ALL TABLES IN SCHEMA peak TO peak_backup;
GRANT SELECT ON ALL SEQUENCES IN SCHEMA peak TO peak_backup;
GRANT SELECT ON public.peak_migrations TO peak_backup;
ALTER DEFAULT PRIVILEGES FOR ROLE peak_owner IN SCHEMA peak GRANT SELECT ON TABLES TO peak_backup;
ALTER DEFAULT PRIVILEGES FOR ROLE peak_owner IN SCHEMA peak GRANT SELECT ON SEQUENCES TO peak_backup;
ALTER ROLE peak_backup SET default_transaction_read_only = on;
