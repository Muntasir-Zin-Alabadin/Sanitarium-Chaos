-- Task 3.10 (design 5.4, Req 25.5): number of Examinations of a Patient deleted by the
-- retention rule (keep the newest 10). Additive: a new column with a default.
ALTER TABLE "patient" ADD COLUMN "deleted_history_count" INTEGER NOT NULL DEFAULT 0;
