-- Fixture: 2 violations in this file.
SELECT pg_advisory_lock(42);
SELECT pg_try_advisory_lock_shared(7);
