-- Persistent PostgreSQL idempotency records for reliable background execution
DO $$ BEGIN
  CREATE TYPE "IdempotencyStatus" AS ENUM (
    'IN_PROGRESS',
    'COMPLETED',
    'RECONCILED_COMPLETED',
    'FAILED_RETRYABLE',
    'FAILED_PERMANENT'
  );
EXCEPTION
  WHEN duplicate_object THEN NULL;
END $$;

CREATE TABLE IF NOT EXISTS "idempotency_records" (
  "id" UUID NOT NULL,
  "idempotency_key" VARCHAR(200) NOT NULL,
  "scope" VARCHAR(100) NOT NULL,
  "workflow_id" UUID,
  "step_id" VARCHAR(120),
  "operation_name" VARCHAR(120) NOT NULL,
  "request_hash" VARCHAR(128) NOT NULL,
  "status" "IdempotencyStatus" NOT NULL DEFAULT 'IN_PROGRESS',
  "attempt_count" INTEGER NOT NULL DEFAULT 1,
  "locked_by" VARCHAR(120),
  "locked_at" TIMESTAMP(3),
  "lock_expires_at" TIMESTAMP(3),
  "external_ref_id" VARCHAR(160),
  "response_payload" JSONB,
  "last_error" TEXT,
  "expires_at" TIMESTAMP(3) NOT NULL,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "idempotency_records_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "idempotency_records_idempotency_key_key"
  ON "idempotency_records"("idempotency_key");

CREATE INDEX IF NOT EXISTS "idempotency_records_status_lock_expires_at_idx"
  ON "idempotency_records"("status", "lock_expires_at");

CREATE INDEX IF NOT EXISTS "idempotency_records_workflow_id_operation_name_idx"
  ON "idempotency_records"("workflow_id", "operation_name");

CREATE INDEX IF NOT EXISTS "idempotency_records_expires_at_idx"
  ON "idempotency_records"("expires_at");

DO $$ BEGIN
  ALTER TABLE "idempotency_records"
    ADD CONSTRAINT "idempotency_records_workflow_id_fkey"
    FOREIGN KEY ("workflow_id") REFERENCES "workflows"("id")
    ON DELETE SET NULL ON UPDATE CASCADE;
EXCEPTION
  WHEN duplicate_object THEN NULL;
END $$;
