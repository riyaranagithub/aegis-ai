-- Add explicit Workflow Execution Engine states (idempotent additive migration)
ALTER TYPE "WorkflowStatus" ADD VALUE IF NOT EXISTS 'CREATED';
ALTER TYPE "WorkflowStatus" ADD VALUE IF NOT EXISTS 'READY';
ALTER TYPE "WorkflowStatus" ADD VALUE IF NOT EXISTS 'WAITING_FOR_APPROVAL';
ALTER TYPE "WorkflowStatus" ADD VALUE IF NOT EXISTS 'RUNNING';
ALTER TYPE "WorkflowStatus" ADD VALUE IF NOT EXISTS 'RECOVERING';
