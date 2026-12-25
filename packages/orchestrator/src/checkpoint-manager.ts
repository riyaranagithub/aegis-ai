import { createHash } from 'node:crypto';
import { prisma, type CheckpointPhase, type Prisma, type StepStatus } from '@aegis/db';

export interface SafeCheckpointContext {
  completedStepIds: string[];
  pendingStepIds: string[];
  completedStepKeys: string[];
  resultsByStepKey: Record<string, Record<string, unknown>>;
  workflowVersion: number;
  executionMetadata: {
    lastCompletedStepKey: string;
    totalSteps: number;
    completedCount: number;
    remainingCount: number;
    savedAt: string;
  };
}

export function computeCheckpointHash(payload: unknown): string {
  return `sha256:${createHash('sha256').update(JSON.stringify(payload)).digest('hex')}`;
}

/**
 * Durable Checkpoint Manager persisting resumable workflow snapshots
 * directly to PostgreSQL after every completed step.
 */
export class CheckpointManager {
  public async saveStepCompletionCheckpoint(params: {
    tx?: Prisma.TransactionClient;
    workflowId: string;
    stepId: string;
    stepKey: string;
    attemptNo: number;
    idempotencyKey: string;
    externalRefId?: string | null;
    inputSnapshot: Record<string, unknown>;
    outputSnapshot: Record<string, unknown>;
    workflowVersion: number;
    completedStepIds: string[];
    pendingStepIds: string[];
    completedStepKeys: string[];
    resultsByStepKey: Record<string, Record<string, unknown>>;
    totalSteps: number;
    phase?: CheckpointPhase;
    stepStatus?: StepStatus;
  }) {
    const client = params.tx ?? prisma;
    const maxCp = await client.checkpoint.aggregate({
      where: { stepId: params.stepId },
      _max: { checkpointSeq: true },
    });
    const nextSeq = (maxCp._max.checkpointSeq ?? 0) + 1;

    const contextSnapshot: SafeCheckpointContext = {
      completedStepIds: [...params.completedStepIds],
      pendingStepIds: [...params.pendingStepIds],
      completedStepKeys: [...params.completedStepKeys],
      resultsByStepKey: { ...params.resultsByStepKey },
      workflowVersion: params.workflowVersion,
      executionMetadata: {
        lastCompletedStepKey: params.stepKey,
        totalSteps: params.totalSteps,
        completedCount: params.completedStepIds.length,
        remainingCount: params.pendingStepIds.length,
        savedAt: new Date().toISOString(),
      },
    };

    const stateHash = computeCheckpointHash({
      workflowId: params.workflowId,
      stepKey: params.stepKey,
      attemptNo: params.attemptNo,
      output: params.outputSnapshot,
      completedStepIds: contextSnapshot.completedStepIds,
      pendingStepIds: contextSnapshot.pendingStepIds,
      workflowVersion: params.workflowVersion,
    });

    return client.checkpoint.create({
      data: {
        workflowId: params.workflowId,
        stepId: params.stepId,
        checkpointSeq: nextSeq,
        phase: params.phase ?? 'POST_EXECUTION',
        stepStatusAtSnapshot: params.stepStatus ?? 'COMPLETED',
        attemptNo: params.attemptNo,
        idempotencyKey: params.idempotencyKey,
        externalRefId: params.externalRefId ?? null,
        inputSnapshot: params.inputSnapshot as Prisma.InputJsonValue,
        outputSnapshot: params.outputSnapshot as Prisma.InputJsonValue,
        workflowContextSnapshot: contextSnapshot as unknown as Prisma.InputJsonValue,
        stateHash,
        isResumable: true,
      },
    });
  }

  public async loadLastSafeCheckpoint(workflowId: string) {
    return prisma.checkpoint.findFirst({
      where: {
        workflowId,
        isResumable: true,
        phase: { in: ['POST_EXECUTION', 'RECONCILED'] },
      },
      orderBy: [{ createdAt: 'desc' }, { checkpointSeq: 'desc' }],
    });
  }
}

export const checkpointManager = new CheckpointManager();
