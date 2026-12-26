import { prisma } from '@aegis/db';
import { PostgresWorkflowExecutionEngine, type EngineStepPlanInput } from '@aegis/orchestrator';
import { NotFoundError } from '../../errors/app-error';
import { emitWorkflowSnapshot } from '../../realtime/socket-server';
import { safeToolRegistry } from '../tools/tool-runner.service';

// Maps planner/runtime step execution cleanly to sandboxed mock tool adapters.
async function runToolForEngine(req: {
  workflowId: string;
  stepId: string;
  stepKey: string;
  toolName: string;
  args: Record<string, unknown>;
  idempotencyKey: string;
  attemptNo: number;
  approvalId?: string;
}) {
  const registered = safeToolRegistry.get(req.toolName);
  if (registered) {
    const out = await registered.tool.execute(req.args, {
      actorId: 'workflow-engine',
      actorRole: 'OPERATOR',
      workflowId: req.workflowId,
      stepId: req.stepId,
      approvalId: req.approvalId,
      idempotencyKey: req.idempotencyKey,
    });
    return {
      output: out,
      externalRefId:
        typeof out.refundId === 'string'
          ? out.refundId
          : typeof out.messageId === 'string'
            ? out.messageId
            : undefined,
    };
  }

  // Safe simulated fallback for orchestration-only steps (e.g., approval.request / record)
  return {
    output: {
      toolName: req.toolName,
      status: 'MOCK_OK',
      echoArgs: req.args,
      simulated: true,
    },
  };
}

export const postgresExecutionEngine = new PostgresWorkflowExecutionEngine({
  stepRunner: runToolForEngine,
  defaultTimeoutMs: 15_000,
  onStateChange: async (workflowId, eventType) => {
    await emitWorkflowSnapshot(workflowId, eventType);
  },
});

export class EngineApiService {
  public async create(params: {
    title: string;
    userPrompt: string;
    actorEmail: string;
    steps: EngineStepPlanInput[];
    idempotencyKey?: string;
  }) {
    const user =
      (await prisma.user.findUnique({ where: { email: params.actorEmail } })) ??
      (await prisma.user.findFirst());
    if (!user) {
      throw new NotFoundError('No seeded user found in PostgreSQL. Run db:seed first.');
    }
    return postgresExecutionEngine.createWorkflow({
      title: params.title,
      userPrompt: params.userPrompt,
      createdById: user.id,
      idempotencyKey: params.idempotencyKey,
      steps: params.steps,
    });
  }

  public async list(createdById?: string) {
    return prisma.workflow.findMany({
      ...(createdById ? { where: { createdById } } : {}),
      orderBy: { createdAt: 'desc' },
      include: {
        steps: { orderBy: { sequenceNo: 'asc' } },
        approvals: true,
      },
      take: 50,
    });
  }

  public async getById(id: string) {
    const wf = await prisma.workflow.findUnique({
      where: { id },
      include: {
        steps: { orderBy: { sequenceNo: 'asc' } },
        approvals: true,
        checkpoints: { orderBy: { createdAt: 'asc' } },
        toolExecutions: { orderBy: { attemptNo: 'asc' } },
        auditLogs: { orderBy: { createdAt: 'desc' } },
      },
    });
    if (!wf) throw new NotFoundError(`Workflow "${id}" not found in PostgreSQL.`);
    return wf;
  }

  public run(id: string, timeoutMs?: number) {
    return postgresExecutionEngine.runWorkflow(id, { timeoutMs });
  }

  public resume(id: string, timeoutMs?: number) {
    return postgresExecutionEngine.runWorkflow(id, { timeoutMs });
  }

  public pause(id: string, actorId: string) {
    return postgresExecutionEngine.pauseWorkflow(id, actorId);
  }

  public cancel(id: string, actorId: string) {
    return postgresExecutionEngine.cancelWorkflow(id, actorId);
  }

  public recover(id: string, actorId: string) {
    return postgresExecutionEngine.recoverWorkflow(id, actorId);
  }
}

export const engineApiService = new EngineApiService();
