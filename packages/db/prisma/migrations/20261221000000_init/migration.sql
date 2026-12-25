-- CreateSchema
CREATE SCHEMA IF NOT EXISTS "public";

-- CreateEnum
CREATE TYPE "UserRole" AS ENUM ('ADMIN', 'APPROVER', 'OPERATOR', 'AUDITOR');

-- CreateEnum
CREATE TYPE "WorkflowStatus" AS ENUM ('PENDING', 'PLANNING', 'NEEDS_CLARIFICATION', 'PLAN_READY', 'POLICY_BLOCKED', 'AWAITING_APPROVAL', 'EXECUTING', 'PAUSED', 'COMPENSATING', 'COMPLETED', 'ROLLED_BACK', 'PARTIALLY_ROLLED_BACK', 'COMPENSATION_FAILED', 'REJECTED', 'EXPIRED', 'CANCELLED', 'FAILED');

-- CreateEnum
CREATE TYPE "StepStatus" AS ENUM ('PENDING', 'BLOCKED_BY_DEPENDENCY', 'READY', 'AWAITING_APPROVAL', 'RUNNING', 'RECONCILING', 'RETRYING', 'COMPLETED', 'FAILED', 'SKIPPED', 'COMPENSATING', 'COMPENSATED', 'SKIPPED_NON_REVERSIBLE', 'COMPENSATION_FAILED');

-- CreateEnum
CREATE TYPE "ApprovalStatus" AS ENUM ('PENDING', 'APPROVED', 'REJECTED', 'MODIFIED_REQUEUE', 'EXPIRED', 'CANCELLED');

-- CreateEnum
CREATE TYPE "RiskLevel" AS ENUM ('LOW', 'MEDIUM', 'HIGH', 'CRITICAL');

-- CreateEnum
CREATE TYPE "ReversibilityClass" AS ENUM ('COMPENSATABLE', 'SEMI_REVERSIBLE', 'NON_REVERSIBLE');

-- CreateEnum
CREATE TYPE "PolicyDecision" AS ENUM ('AUTO_ALLOW', 'REQUIRE_APPROVAL', 'REQUIRE_DUAL_APPROVAL', 'DENY');

-- CreateEnum
CREATE TYPE "ProviderMode" AS ENUM ('MOCK', 'TEST_LIVE');

-- CreateEnum
CREATE TYPE "ToolCategory" AS ENUM ('PAYMENT', 'COMMUNICATION', 'RECORD', 'NOTIFICATION');

-- CreateEnum
CREATE TYPE "ToolExecutionStatus" AS ENUM ('STARTED', 'SUCCEEDED', 'FAILED', 'TIMEOUT_AMBIGUOUS', 'RECONCILED');

-- CreateEnum
CREATE TYPE "ErrorClass" AS ENUM ('TRANSIENT', 'RATE_LIMITED', 'TIMEOUT_AMBIGUOUS', 'BUSINESS_ERROR', 'POLICY_VIOLATION', 'PERMANENT');

-- CreateEnum
CREATE TYPE "CheckpointPhase" AS ENUM ('PRE_EXECUTION', 'INTENT_RECORDED', 'POST_EXECUTION', 'RECONCILED', 'PRE_COMPENSATION', 'POST_COMPENSATION');

-- CreateEnum
CREATE TYPE "CompensationStrategy" AS ENUM ('AUTO_REVERSE', 'CORRECTION_NOTICE', 'MANUAL_TASK');

-- CreateEnum
CREATE TYPE "CompensationStatus" AS ENUM ('PENDING', 'EXECUTING', 'COMPLETED', 'SKIPPED_NON_REVERSIBLE', 'FAILED');

-- CreateEnum
CREATE TYPE "ActorType" AS ENUM ('USER', 'AGENT', 'SYSTEM', 'WEBHOOK');

-- CreateEnum
CREATE TYPE "NotificationType" AS ENUM ('APPROVAL_REQUIRED', 'WORKFLOW_COMPLETED', 'WORKFLOW_FAILED', 'ROLLBACK_COMPLETED', 'NON_REVERSIBLE_WARNING', 'MANUAL_REVIEW_REQUIRED', 'SYSTEM');

-- CreateTable
CREATE TABLE "users" (
    "id" UUID NOT NULL,
    "email" VARCHAR(255) NOT NULL,
    "name" VARCHAR(150) NOT NULL,
    "password_hash" TEXT NOT NULL,
    "role" "UserRole" NOT NULL DEFAULT 'OPERATOR',
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "users_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "workflows" (
    "id" UUID NOT NULL,
    "trace_id" VARCHAR(64) NOT NULL,
    "title" VARCHAR(240) NOT NULL,
    "user_prompt" TEXT NOT NULL,
    "parsed_intent" JSONB,
    "plan_summary" TEXT,
    "plan_hash" VARCHAR(128) NOT NULL,
    "model_name" VARCHAR(100),
    "status" "WorkflowStatus" NOT NULL DEFAULT 'PENDING',
    "risk_level" "RiskLevel" NOT NULL DEFAULT 'LOW',
    "max_risk_score" INTEGER NOT NULL DEFAULT 0,
    "provider_mode" "ProviderMode" NOT NULL DEFAULT 'MOCK',
    "chaos_config" JSONB,
    "requires_manual_review" BOOLEAN NOT NULL DEFAULT false,
    "failure_reason" TEXT,
    "idempotency_key" VARCHAR(128),
    "version" INTEGER NOT NULL DEFAULT 1,
    "started_at" TIMESTAMP(3),
    "completed_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,
    "created_by_id" UUID NOT NULL,

    CONSTRAINT "workflows_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "workflow_steps" (
    "id" UUID NOT NULL,
    "workflow_id" UUID NOT NULL,
    "step_key" VARCHAR(64) NOT NULL,
    "sequence_no" INTEGER NOT NULL,
    "depends_on_keys" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "tool_name" VARCHAR(120) NOT NULL,
    "tool_version" VARCHAR(32) NOT NULL DEFAULT '1.0.0',
    "action_name" VARCHAR(120) NOT NULL,
    "description" TEXT NOT NULL,
    "status" "StepStatus" NOT NULL DEFAULT 'PENDING',
    "reversibility" "ReversibilityClass" NOT NULL DEFAULT 'COMPENSATABLE',
    "risk_level" "RiskLevel" NOT NULL DEFAULT 'LOW',
    "risk_score" INTEGER NOT NULL DEFAULT 0,
    "policy_decision" "PolicyDecision" NOT NULL DEFAULT 'AUTO_ALLOW',
    "policy_evaluation" JSONB,
    "requires_approval" BOOLEAN NOT NULL DEFAULT false,
    "input_payload" JSONB NOT NULL,
    "output_payload" JSONB,
    "error_class" "ErrorClass",
    "error_code" VARCHAR(100),
    "error_message" TEXT,
    "error_details" JSONB,
    "idempotency_key" VARCHAR(160) NOT NULL,
    "external_ref_id" VARCHAR(160),
    "attempt_count" INTEGER NOT NULL DEFAULT 0,
    "max_attempts" INTEGER NOT NULL DEFAULT 3,
    "version" INTEGER NOT NULL DEFAULT 1,
    "started_at" TIMESTAMP(3),
    "completed_at" TIMESTAMP(3),
    "failed_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,
    "connected_tool_id" UUID,

    CONSTRAINT "workflow_steps_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "approvals" (
    "id" UUID NOT NULL,
    "workflow_id" UUID NOT NULL,
    "step_id" UUID NOT NULL,
    "action_name" VARCHAR(120) NOT NULL,
    "tool_name" VARCHAR(120) NOT NULL,
    "plan_hash" VARCHAR(128) NOT NULL,
    "status" "ApprovalStatus" NOT NULL DEFAULT 'PENDING',
    "risk_level" "RiskLevel" NOT NULL,
    "risk_score" INTEGER NOT NULL,
    "required_approvals" INTEGER NOT NULL DEFAULT 1,
    "human_summary" TEXT NOT NULL,
    "triggered_rules" JSONB NOT NULL DEFAULT '[]',
    "original_payload" JSONB NOT NULL,
    "modified_payload" JSONB,
    "decision_note" TEXT,
    "version" INTEGER NOT NULL DEFAULT 1,
    "expires_at" TIMESTAMP(3) NOT NULL,
    "decided_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,
    "requested_by_id" UUID NOT NULL,
    "decided_by_id" UUID,

    CONSTRAINT "approvals_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "checkpoints" (
    "id" UUID NOT NULL,
    "workflow_id" UUID NOT NULL,
    "step_id" UUID NOT NULL,
    "checkpoint_seq" INTEGER NOT NULL,
    "phase" "CheckpointPhase" NOT NULL,
    "step_status_at_snapshot" "StepStatus" NOT NULL,
    "attempt_no" INTEGER NOT NULL DEFAULT 0,
    "idempotency_key" VARCHAR(160) NOT NULL,
    "external_ref_id" VARCHAR(160),
    "input_snapshot" JSONB NOT NULL,
    "output_snapshot" JSONB,
    "workflow_context_snapshot" JSONB,
    "state_hash" VARCHAR(128) NOT NULL,
    "is_resumable" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "checkpoints_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "tool_executions" (
    "id" UUID NOT NULL,
    "workflow_id" UUID NOT NULL,
    "step_id" UUID NOT NULL,
    "connected_tool_id" UUID,
    "tool_name" VARCHAR(120) NOT NULL,
    "tool_version" VARCHAR(32) NOT NULL DEFAULT '1.0.0',
    "provider_mode" "ProviderMode" NOT NULL DEFAULT 'MOCK',
    "attempt_no" INTEGER NOT NULL DEFAULT 1,
    "idempotency_key" VARCHAR(180) NOT NULL,
    "status" "ToolExecutionStatus" NOT NULL DEFAULT 'STARTED',
    "input_payload" JSONB NOT NULL,
    "output_payload" JSONB,
    "external_ref_id" VARCHAR(160),
    "error_class" "ErrorClass",
    "error_code" VARCHAR(100),
    "error_message" TEXT,
    "duration_ms" INTEGER,
    "started_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "completed_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "tool_executions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "audit_logs" (
    "id" UUID NOT NULL,
    "workflow_id" UUID,
    "actor_id" UUID,
    "actor_type" "ActorType" NOT NULL,
    "actor_label" VARCHAR(160) NOT NULL,
    "action" VARCHAR(120) NOT NULL,
    "resource_type" VARCHAR(80) NOT NULL,
    "resource_id" VARCHAR(120) NOT NULL,
    "trace_id" VARCHAR(64),
    "details" JSONB NOT NULL DEFAULT '{}',
    "prev_hash" VARCHAR(128) NOT NULL,
    "event_hash" VARCHAR(128) NOT NULL,
    "ip_address" VARCHAR(64),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "audit_logs_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "compensation_logs" (
    "id" UUID NOT NULL,
    "workflow_id" UUID NOT NULL,
    "original_step_id" UUID NOT NULL,
    "compensation_tool" VARCHAR(120),
    "strategy" "CompensationStrategy" NOT NULL,
    "status" "CompensationStatus" NOT NULL DEFAULT 'PENDING',
    "reason" TEXT NOT NULL,
    "idempotency_key" VARCHAR(180) NOT NULL,
    "input_payload" JSONB NOT NULL,
    "output_payload" JSONB,
    "external_ref_id" VARCHAR(160),
    "attempt_count" INTEGER NOT NULL DEFAULT 0,
    "last_error" TEXT,
    "executed_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "compensation_logs_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "connected_tools" (
    "id" UUID NOT NULL,
    "name" VARCHAR(120) NOT NULL,
    "display_name" VARCHAR(160) NOT NULL,
    "provider" VARCHAR(100) NOT NULL,
    "version" VARCHAR(32) NOT NULL DEFAULT '1.0.0',
    "category" "ToolCategory" NOT NULL,
    "description" TEXT NOT NULL,
    "reversibility" "ReversibilityClass" NOT NULL,
    "base_risk_score" INTEGER NOT NULL DEFAULT 10,
    "compensation_tool" VARCHAR(120),
    "provider_mode" "ProviderMode" NOT NULL DEFAULT 'MOCK',
    "is_connected" BOOLEAN NOT NULL DEFAULT false,
    "is_enabled" BOOLEAN NOT NULL DEFAULT true,
    "policy_config" JSONB NOT NULL DEFAULT '{}',
    "input_schema_json" JSONB,
    "last_health_check" TIMESTAMP(3),
    "configured_by_id" UUID,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "connected_tools_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "notifications" (
    "id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "workflow_id" UUID,
    "type" "NotificationType" NOT NULL,
    "title" VARCHAR(200) NOT NULL,
    "message" TEXT NOT NULL,
    "metadata" JSONB DEFAULT '{}',
    "is_read" BOOLEAN NOT NULL DEFAULT false,
    "read_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "notifications_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "users_email_key" ON "users"("email");

-- CreateIndex
CREATE INDEX "users_role_is_active_idx" ON "users"("role", "is_active");

-- CreateIndex
CREATE UNIQUE INDEX "workflows_trace_id_key" ON "workflows"("trace_id");

-- CreateIndex
CREATE UNIQUE INDEX "workflows_idempotency_key_key" ON "workflows"("idempotency_key");

-- CreateIndex
CREATE INDEX "workflows_status_updated_at_idx" ON "workflows"("status", "updated_at" DESC);

-- CreateIndex
CREATE INDEX "workflows_risk_level_status_idx" ON "workflows"("risk_level", "status");

-- CreateIndex
CREATE INDEX "workflows_created_by_id_created_at_idx" ON "workflows"("created_by_id", "created_at" DESC);

-- CreateIndex
CREATE INDEX "workflows_requires_manual_review_status_idx" ON "workflows"("requires_manual_review", "status");

-- CreateIndex
CREATE UNIQUE INDEX "workflow_steps_idempotency_key_key" ON "workflow_steps"("idempotency_key");

-- CreateIndex
CREATE INDEX "workflow_steps_workflow_id_status_idx" ON "workflow_steps"("workflow_id", "status");

-- CreateIndex
CREATE INDEX "workflow_steps_tool_name_status_idx" ON "workflow_steps"("tool_name", "status");

-- CreateIndex
CREATE UNIQUE INDEX "workflow_steps_workflow_id_step_key_key" ON "workflow_steps"("workflow_id", "step_key");

-- CreateIndex
CREATE UNIQUE INDEX "workflow_steps_workflow_id_sequence_no_key" ON "workflow_steps"("workflow_id", "sequence_no");

-- CreateIndex
CREATE INDEX "approvals_status_expires_at_idx" ON "approvals"("status", "expires_at");

-- CreateIndex
CREATE INDEX "approvals_workflow_id_step_id_idx" ON "approvals"("workflow_id", "step_id");

-- CreateIndex
CREATE INDEX "approvals_risk_level_status_idx" ON "approvals"("risk_level", "status");

-- CreateIndex
CREATE INDEX "approvals_requested_by_id_idx" ON "approvals"("requested_by_id");

-- CreateIndex
CREATE INDEX "checkpoints_workflow_id_created_at_idx" ON "checkpoints"("workflow_id", "created_at" DESC);

-- CreateIndex
CREATE INDEX "checkpoints_idempotency_key_idx" ON "checkpoints"("idempotency_key");

-- CreateIndex
CREATE UNIQUE INDEX "checkpoints_step_id_checkpoint_seq_key" ON "checkpoints"("step_id", "checkpoint_seq");

-- CreateIndex
CREATE UNIQUE INDEX "tool_executions_idempotency_key_key" ON "tool_executions"("idempotency_key");

-- CreateIndex
CREATE INDEX "tool_executions_workflow_id_step_id_idx" ON "tool_executions"("workflow_id", "step_id");

-- CreateIndex
CREATE INDEX "tool_executions_status_started_at_idx" ON "tool_executions"("status", "started_at" DESC);

-- CreateIndex
CREATE INDEX "tool_executions_external_ref_id_idx" ON "tool_executions"("external_ref_id");

-- CreateIndex
CREATE UNIQUE INDEX "tool_executions_step_id_attempt_no_key" ON "tool_executions"("step_id", "attempt_no");

-- CreateIndex
CREATE UNIQUE INDEX "audit_logs_event_hash_key" ON "audit_logs"("event_hash");

-- CreateIndex
CREATE INDEX "audit_logs_workflow_id_created_at_idx" ON "audit_logs"("workflow_id", "created_at" DESC);

-- CreateIndex
CREATE INDEX "audit_logs_actor_id_created_at_idx" ON "audit_logs"("actor_id", "created_at" DESC);

-- CreateIndex
CREATE INDEX "audit_logs_action_created_at_idx" ON "audit_logs"("action", "created_at" DESC);

-- CreateIndex
CREATE INDEX "audit_logs_trace_id_idx" ON "audit_logs"("trace_id");

-- CreateIndex
CREATE UNIQUE INDEX "compensation_logs_idempotency_key_key" ON "compensation_logs"("idempotency_key");

-- CreateIndex
CREATE INDEX "compensation_logs_workflow_id_status_idx" ON "compensation_logs"("workflow_id", "status");

-- CreateIndex
CREATE INDEX "compensation_logs_original_step_id_idx" ON "compensation_logs"("original_step_id");

-- CreateIndex
CREATE UNIQUE INDEX "connected_tools_name_key" ON "connected_tools"("name");

-- CreateIndex
CREATE INDEX "connected_tools_category_is_enabled_idx" ON "connected_tools"("category", "is_enabled");

-- CreateIndex
CREATE INDEX "connected_tools_provider_mode_is_connected_idx" ON "connected_tools"("provider_mode", "is_connected");

-- CreateIndex
CREATE INDEX "notifications_user_id_is_read_created_at_idx" ON "notifications"("user_id", "is_read", "created_at" DESC);

-- CreateIndex
CREATE INDEX "notifications_workflow_id_idx" ON "notifications"("workflow_id");

-- AddForeignKey
ALTER TABLE "workflows" ADD CONSTRAINT "workflows_created_by_id_fkey" FOREIGN KEY ("created_by_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "workflow_steps" ADD CONSTRAINT "workflow_steps_workflow_id_fkey" FOREIGN KEY ("workflow_id") REFERENCES "workflows"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "workflow_steps" ADD CONSTRAINT "workflow_steps_connected_tool_id_fkey" FOREIGN KEY ("connected_tool_id") REFERENCES "connected_tools"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "approvals" ADD CONSTRAINT "approvals_workflow_id_fkey" FOREIGN KEY ("workflow_id") REFERENCES "workflows"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "approvals" ADD CONSTRAINT "approvals_step_id_fkey" FOREIGN KEY ("step_id") REFERENCES "workflow_steps"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "approvals" ADD CONSTRAINT "approvals_requested_by_id_fkey" FOREIGN KEY ("requested_by_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "approvals" ADD CONSTRAINT "approvals_decided_by_id_fkey" FOREIGN KEY ("decided_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "checkpoints" ADD CONSTRAINT "checkpoints_workflow_id_fkey" FOREIGN KEY ("workflow_id") REFERENCES "workflows"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "checkpoints" ADD CONSTRAINT "checkpoints_step_id_fkey" FOREIGN KEY ("step_id") REFERENCES "workflow_steps"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "tool_executions" ADD CONSTRAINT "tool_executions_workflow_id_fkey" FOREIGN KEY ("workflow_id") REFERENCES "workflows"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "tool_executions" ADD CONSTRAINT "tool_executions_step_id_fkey" FOREIGN KEY ("step_id") REFERENCES "workflow_steps"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "tool_executions" ADD CONSTRAINT "tool_executions_connected_tool_id_fkey" FOREIGN KEY ("connected_tool_id") REFERENCES "connected_tools"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "audit_logs" ADD CONSTRAINT "audit_logs_workflow_id_fkey" FOREIGN KEY ("workflow_id") REFERENCES "workflows"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "audit_logs" ADD CONSTRAINT "audit_logs_actor_id_fkey" FOREIGN KEY ("actor_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "compensation_logs" ADD CONSTRAINT "compensation_logs_workflow_id_fkey" FOREIGN KEY ("workflow_id") REFERENCES "workflows"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "compensation_logs" ADD CONSTRAINT "compensation_logs_original_step_id_fkey" FOREIGN KEY ("original_step_id") REFERENCES "workflow_steps"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "connected_tools" ADD CONSTRAINT "connected_tools_configured_by_id_fkey" FOREIGN KEY ("configured_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "notifications" ADD CONSTRAINT "notifications_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "notifications" ADD CONSTRAINT "notifications_workflow_id_fkey" FOREIGN KEY ("workflow_id") REFERENCES "workflows"("id") ON DELETE SET NULL ON UPDATE CASCADE;

