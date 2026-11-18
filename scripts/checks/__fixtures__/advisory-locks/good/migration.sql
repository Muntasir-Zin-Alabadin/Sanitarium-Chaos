-- Fixture: transaction-level locks only, 0 violations.
BEGIN;
SELECT pg_advisory_xact_lock(42);
SELECT pg_try_advisory_xact_lock(7);
COMMIT;
