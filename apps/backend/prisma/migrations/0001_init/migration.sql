-- CreateSchema
CREATE SCHEMA IF NOT EXISTS "public";

-- CreateEnum
CREATE TYPE "seed_key" AS ENUM ('AUTH_LOGIN', 'LEDGER_TRANSFER', 'PROFILE_UPDATE');

-- CreateEnum
CREATE TYPE "treatment_kind" AS ENUM ('VULNERABLE', 'TREATED');

-- CreateEnum
CREATE TYPE "examination_status" AS ENUM ('RUNNING', 'COMPLETED', 'BASELINE_FAILED', 'INTERRUPTED', 'ABORTED_TIMEOUT');

-- CreateEnum
CREATE TYPE "gen_source" AS ENUM ('AI_GENERATED', 'DETERMINISTIC_FALLBACK');

-- CreateEnum
CREATE TYPE "fallback_reason" AS ENUM ('TIMEOUT', 'INVALID_OUTPUT', 'RATE_LIMIT', 'NOT_CONFIGURED', 'TIME_BUDGET', 'PROVIDER_ERROR');

-- CreateEnum
CREATE TYPE "test_category" AS ENUM ('MISSING_REQUIRED', 'NULL_VALUE', 'TYPE_MISMATCH', 'NEGATIVE_VALUE', 'BOUNDARY_VALUE', 'NESTED_OBJECT', 'OVERSIZED_INPUT', 'MASS_ASSIGNMENT', 'SQL_CANARY');

-- CreateEnum
CREATE TYPE "failure_class" AS ENUM ('VALID_REJECTION', 'UNEXPECTED_CRASH', 'IMPROPER_VALIDATION', 'SUSPICIOUS_ACCEPTANCE', 'POTENTIAL_SECURITY_ISSUE');

-- CreateEnum
CREATE TYPE "exec_kind" AS ENUM ('BASELINE', 'ADVERSARIAL', 'VERIFY_REPLAY', 'VERIFY_BASELINE');

-- CreateEnum
CREATE TYPE "exec_mode" AS ENUM ('DIRECT_SERVICE_INVOCATION', 'IN_PROCESS_HTTP_INJECTION', 'EXTERNAL_HTTP');

-- CreateEnum
CREATE TYPE "lease_kind" AS ENUM ('EXAMINATION', 'JOB');

-- CreateEnum
CREATE TYPE "verify_result" AS ENUM ('PASS', 'FAIL');

-- CreateTable
CREATE TABLE "session" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "token_hash" CHAR(64) NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "last_activity_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expires_at" TIMESTAMPTZ(3) NOT NULL,
    "exec_window_start" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "exec_count" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "session_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "patient" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "session_id" UUID NOT NULL,
    "seed_key" "seed_key",
    "seed_version" INTEGER,
    "kind" VARCHAR(16) NOT NULL DEFAULT 'DEMO_LAB',
    "label" VARCHAR(80) NOT NULL,
    "method" VARCHAR(8) NOT NULL,
    "route" VARCHAR(120) NOT NULL,
    "framework" VARCHAR(32) NOT NULL,
    "baseline_payload" JSONB NOT NULL,
    "expected_baseline" JSONB NOT NULL,
    "source_context" JSONB NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "patient_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "treatment_state" (
    "patient_id" UUID NOT NULL,
    "session_id" UUID NOT NULL,
    "state" "treatment_kind" NOT NULL DEFAULT 'VULNERABLE',
    "version" INTEGER NOT NULL DEFAULT 0,
    "reset_epoch" INTEGER NOT NULL DEFAULT 0,
    "treatment_id" VARCHAR(64),
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "treatment_state_pkey" PRIMARY KEY ("patient_id")
);

-- CreateTable
CREATE TABLE "reset_event" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "session_id" UUID NOT NULL,
    "patient_id" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "previous_state" "treatment_kind" NOT NULL,
    "previous_version" INTEGER NOT NULL,
    "previous_reset_epoch" INTEGER NOT NULL,

    CONSTRAINT "reset_event_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "examination" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "session_id" UUID NOT NULL,
    "patient_id" UUID NOT NULL,
    "client_request_id" UUID NOT NULL,
    "status" "examination_status" NOT NULL,
    "abort_reason" VARCHAR(64),
    "reset_epoch" INTEGER NOT NULL,
    "treatment_version_at_start" INTEGER NOT NULL,
    "gen_source" VARCHAR(32),
    "fallback_reason" "fallback_reason",
    "discard_log" JSONB,
    "planned_count" INTEGER NOT NULL DEFAULT 0,
    "executed_count" INTEGER NOT NULL DEFAULT 0,
    "not_executed_count" INTEGER NOT NULL DEFAULT 0,
    "lease_id" UUID,
    "job_lease_id" UUID,
    "started_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "finished_at" TIMESTAMPTZ(3),

    CONSTRAINT "examination_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "test_case" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "session_id" UUID NOT NULL,
    "examination_id" UUID NOT NULL,
    "ordinal" INTEGER NOT NULL,
    "name" VARCHAR(80) NOT NULL,
    "category" "test_category" NOT NULL,
    "payload" JSONB NOT NULL,
    "purpose" VARCHAR(240) NOT NULL,
    "security_concern" VARCHAR(240) NOT NULL,
    "expected_outcome" JSONB NOT NULL,
    "source" "gen_source" NOT NULL,
    "ai_note" VARCHAR(300),
    "executed" BOOLEAN NOT NULL DEFAULT false,

    CONSTRAINT "test_case_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "execution_result" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "session_id" UUID NOT NULL,
    "patient_id" UUID NOT NULL,
    "examination_id" UUID,
    "test_case_id" UUID,
    "verification_id" UUID,
    "kind" "exec_kind" NOT NULL,
    "status" INTEGER NOT NULL,
    "body" VARCHAR(8192) NOT NULL,
    "body_truncated" BOOLEAN NOT NULL,
    "headers" JSONB NOT NULL,
    "latency_ms" DOUBLE PRECISION NOT NULL,
    "flatline" BOOLEAN NOT NULL,
    "stack_trace" VARCHAR(4096),
    "executor_kind" VARCHAR(64) NOT NULL,
    "execution_mode" "exec_mode" NOT NULL,
    "matched_vulnerability_id" VARCHAR(64),
    "treatment_state" "treatment_kind" NOT NULL,
    "treatment_version" INTEGER NOT NULL,
    "reset_epoch" INTEGER NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "execution_result_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "finding" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "session_id" UUID NOT NULL,
    "patient_id" UUID NOT NULL,
    "examination_id" UUID NOT NULL,
    "test_case_id" UUID NOT NULL,
    "result_id" UUID NOT NULL,
    "failure_class" "failure_class" NOT NULL,
    "rule_id" VARCHAR(64) NOT NULL,
    "severity" VARCHAR(16) NOT NULL,
    "confidence" VARCHAR(16) NOT NULL,
    "justification" VARCHAR(300) NOT NULL,
    "expected" JSONB NOT NULL,
    "actual" JSONB NOT NULL,
    "deterministic_observation" VARCHAR(600) NOT NULL,
    "ai_interpretation" VARCHAR(800),
    "is_primary" BOOLEAN NOT NULL,
    "reset_epoch" INTEGER NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "finding_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "autopsy_report" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "session_id" UUID NOT NULL,
    "finding_id" UUID NOT NULL,
    "source" "gen_source" NOT NULL,
    "fallback_reason" "fallback_reason",
    "report" JSONB NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "autopsy_report_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "verification_attempt" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "session_id" UUID NOT NULL,
    "patient_id" UUID NOT NULL,
    "finding_id" UUID NOT NULL,
    "result" "verify_result" NOT NULL,
    "assertions" JSONB NOT NULL,
    "before_result_id" UUID NOT NULL,
    "replay_result_id" UUID NOT NULL,
    "baseline_result_id" UUID NOT NULL,
    "execution_modes" JSONB NOT NULL,
    "treatment_state" "treatment_kind" NOT NULL,
    "treatment_version" INTEGER NOT NULL,
    "reset_epoch" INTEGER NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "verification_attempt_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "lease" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "kind" "lease_kind" NOT NULL,
    "owner_token" VARCHAR(64) NOT NULL,
    "ref_id" UUID,
    "expires_at" TIMESTAMPTZ(3) NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "lease_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "gemini_quota" (
    "day_key" VARCHAR(10) NOT NULL,
    "day_count" INTEGER NOT NULL,
    "minute_key" VARCHAR(32) NOT NULL,
    "minute_count" INTEGER NOT NULL,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "gemini_quota_pkey" PRIMARY KEY ("day_key")
);

-- CreateTable
CREATE TABLE "maintenance_state" (
    "key" VARCHAR(32) NOT NULL,
    "next_run_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "lease_until" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "maintenance_state_pkey" PRIMARY KEY ("key")
);

-- CreateIndex
CREATE UNIQUE INDEX "session_token_hash_key" ON "session"("token_hash");

-- CreateIndex
CREATE INDEX "session_expires_at_idx" ON "session"("expires_at");

-- CreateIndex
CREATE INDEX "session_created_at_idx" ON "session"("created_at");

-- CreateIndex
CREATE UNIQUE INDEX "patient_session_id_seed_key_key" ON "patient"("session_id", "seed_key");

-- CreateIndex
CREATE INDEX "treatment_state_session_id_idx" ON "treatment_state"("session_id");

-- CreateIndex
CREATE INDEX "reset_event_patient_id_created_at_idx" ON "reset_event"("patient_id", "created_at" DESC);

-- CreateIndex
CREATE INDEX "reset_event_session_id_idx" ON "reset_event"("session_id");

-- CreateIndex
CREATE INDEX "examination_patient_id_started_at_idx" ON "examination"("patient_id", "started_at" DESC);

-- CreateIndex
CREATE UNIQUE INDEX "examination_session_id_client_request_id_key" ON "examination"("session_id", "client_request_id");

-- CreateIndex
CREATE INDEX "test_case_session_id_idx" ON "test_case"("session_id");

-- CreateIndex
CREATE UNIQUE INDEX "test_case_examination_id_ordinal_key" ON "test_case"("examination_id", "ordinal");

-- CreateIndex
CREATE INDEX "execution_result_examination_id_idx" ON "execution_result"("examination_id");

-- CreateIndex
CREATE INDEX "execution_result_verification_id_idx" ON "execution_result"("verification_id");

-- CreateIndex
CREATE INDEX "execution_result_test_case_id_idx" ON "execution_result"("test_case_id");

-- CreateIndex
CREATE INDEX "execution_result_session_id_idx" ON "execution_result"("session_id");

-- CreateIndex
CREATE UNIQUE INDEX "finding_test_case_id_key" ON "finding"("test_case_id");

-- CreateIndex
CREATE UNIQUE INDEX "finding_result_id_key" ON "finding"("result_id");

-- CreateIndex
CREATE INDEX "finding_examination_id_idx" ON "finding"("examination_id");

-- CreateIndex
CREATE INDEX "finding_session_id_idx" ON "finding"("session_id");

-- CreateIndex
CREATE UNIQUE INDEX "autopsy_report_finding_id_key" ON "autopsy_report"("finding_id");

-- CreateIndex
CREATE INDEX "autopsy_report_session_id_idx" ON "autopsy_report"("session_id");

-- CreateIndex
CREATE INDEX "verification_attempt_patient_id_created_at_idx" ON "verification_attempt"("patient_id", "created_at" DESC);

-- CreateIndex
CREATE INDEX "verification_attempt_finding_id_idx" ON "verification_attempt"("finding_id");

-- CreateIndex
CREATE INDEX "verification_attempt_session_id_idx" ON "verification_attempt"("session_id");

-- CreateIndex
CREATE INDEX "lease_kind_expires_at_idx" ON "lease"("kind", "expires_at");

-- AddForeignKey
ALTER TABLE "patient" ADD CONSTRAINT "patient_session_id_fkey" FOREIGN KEY ("session_id") REFERENCES "session"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "treatment_state" ADD CONSTRAINT "treatment_state_patient_id_fkey" FOREIGN KEY ("patient_id") REFERENCES "patient"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "treatment_state" ADD CONSTRAINT "treatment_state_session_id_fkey" FOREIGN KEY ("session_id") REFERENCES "session"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "reset_event" ADD CONSTRAINT "reset_event_session_id_fkey" FOREIGN KEY ("session_id") REFERENCES "session"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "reset_event" ADD CONSTRAINT "reset_event_patient_id_fkey" FOREIGN KEY ("patient_id") REFERENCES "patient"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "examination" ADD CONSTRAINT "examination_session_id_fkey" FOREIGN KEY ("session_id") REFERENCES "session"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "examination" ADD CONSTRAINT "examination_patient_id_fkey" FOREIGN KEY ("patient_id") REFERENCES "patient"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "test_case" ADD CONSTRAINT "test_case_session_id_fkey" FOREIGN KEY ("session_id") REFERENCES "session"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "test_case" ADD CONSTRAINT "test_case_examination_id_fkey" FOREIGN KEY ("examination_id") REFERENCES "examination"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "execution_result" ADD CONSTRAINT "execution_result_session_id_fkey" FOREIGN KEY ("session_id") REFERENCES "session"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "execution_result" ADD CONSTRAINT "execution_result_patient_id_fkey" FOREIGN KEY ("patient_id") REFERENCES "patient"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "execution_result" ADD CONSTRAINT "execution_result_examination_id_fkey" FOREIGN KEY ("examination_id") REFERENCES "examination"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "execution_result" ADD CONSTRAINT "execution_result_test_case_id_fkey" FOREIGN KEY ("test_case_id") REFERENCES "test_case"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "execution_result" ADD CONSTRAINT "execution_result_verification_id_fkey" FOREIGN KEY ("verification_id") REFERENCES "verification_attempt"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "finding" ADD CONSTRAINT "finding_session_id_fkey" FOREIGN KEY ("session_id") REFERENCES "session"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "finding" ADD CONSTRAINT "finding_patient_id_fkey" FOREIGN KEY ("patient_id") REFERENCES "patient"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "finding" ADD CONSTRAINT "finding_examination_id_fkey" FOREIGN KEY ("examination_id") REFERENCES "examination"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "finding" ADD CONSTRAINT "finding_test_case_id_fkey" FOREIGN KEY ("test_case_id") REFERENCES "test_case"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "finding" ADD CONSTRAINT "finding_result_id_fkey" FOREIGN KEY ("result_id") REFERENCES "execution_result"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "autopsy_report" ADD CONSTRAINT "autopsy_report_session_id_fkey" FOREIGN KEY ("session_id") REFERENCES "session"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "autopsy_report" ADD CONSTRAINT "autopsy_report_finding_id_fkey" FOREIGN KEY ("finding_id") REFERENCES "finding"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "verification_attempt" ADD CONSTRAINT "verification_attempt_session_id_fkey" FOREIGN KEY ("session_id") REFERENCES "session"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "verification_attempt" ADD CONSTRAINT "verification_attempt_patient_id_fkey" FOREIGN KEY ("patient_id") REFERENCES "patient"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "verification_attempt" ADD CONSTRAINT "verification_attempt_finding_id_fkey" FOREIGN KEY ("finding_id") REFERENCES "finding"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- ---------------------------------------------------------------------------
-- Raw section (design 5.3): SQL the Prisma schema cannot express.
-- Hand-written; keep it at the end of this file. Later migrations that Prisma
-- generates must not drop these objects.
-- ---------------------------------------------------------------------------

-- One RUNNING Examination per Patient.
CREATE UNIQUE INDEX "examination_one_running_per_patient" ON "examination" ("patient_id") WHERE "status" = 'RUNNING';

-- Seeded Patients must have a seed key and the Demo_Lab kind; external rows (P1) must not.
ALTER TABLE "patient" ADD CONSTRAINT "patient_kind_seed_chk" CHECK (("kind" = 'DEMO_LAB') = ("seed_key" IS NOT NULL));

-- Only the lower-case hex SHA-256 of the Session_Token is stored (Req 20.3).
ALTER TABLE "session" ADD CONSTRAINT "session_token_hash_chk" CHECK ("token_hash" ~ '^[0-9a-f]{64}$');

-- Gemini counters never go negative.
ALTER TABLE "gemini_quota" ADD CONSTRAINT "gemini_counts_chk" CHECK ("day_count" >= 0 AND "minute_count" >= 0);

-- Cleanup scheduling row.
INSERT INTO "maintenance_state" ("key") VALUES ('cleanup');
