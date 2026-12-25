import { prisma, verifyAuditChain, type ActorType, type Prisma } from '@aegis/db';
import { UserRole } from '@aegis/shared';
import type { Request, Response } from 'express';
import { ForbiddenError, NotFoundError, UnauthorizedError } from '../errors/app-error';
import { sendSuccess } from '../utils/http';
import { resolveDbUserId } from '../utils/resolve-db-user';

const parseLimit = (value: unknown, fallback = 100, max = 500): number => {
  const n = Number(value);
  if (!Number.isInteger(n) || n <= 0) return fallback;
  return Math.min(n, max);
};

const parseOffset = (value: unknown): number => {
  const n = Number(value);
  if (!Number.isInteger(n) || n < 0) return 0;
  return n;
};

const isUuid = (value: string): boolean =>
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value);

const VALID_ACTOR_TYPES = new Set<string>(['USER', 'AGENT', 'SYSTEM', 'TOOL', 'SCHEDULER']);

export const auditController = {
  /**
   * Append-only PostgreSQL audit log query (ADMIN / AUDITOR only).
   */
  async list(req: Request, res: Response) {
    const workflowId =
      typeof req.query.workflowId === 'string' && req.query.workflowId.trim()
        ? req.query.workflowId.trim()
        : undefined;
    const action =
      typeof req.query.action === 'string' && req.query.action.trim()
        ? req.query.action.trim()
        : undefined;
    const actorType =
      typeof req.query.actorType === 'string' && VALID_ACTOR_TYPES.has(req.query.actorType)
        ? (req.query.actorType as ActorType)
        : undefined;
    const resourceType =
      typeof req.query.resourceType === 'string' && req.query.resourceType.trim()
        ? req.query.resourceType.trim()
        : undefined;
    const search =
      typeof req.query.search === 'string' && req.query.search.trim()
        ? req.query.search.trim()
        : undefined;
    const from =
      typeof req.query.from === 'string' && !Number.isNaN(Date.parse(req.query.from))
        ? new Date(req.query.from)
        : undefined;
    const to =
      typeof req.query.to === 'string' && !Number.isNaN(Date.parse(req.query.to))
        ? new Date(req.query.to)
        : undefined;
    const limit = parseLimit(req.query.limit);
    const offset = parseOffset(req.query.offset);

    const where: Prisma.AuditLogWhereInput = {
      ...(workflowId && isUuid(workflowId) ? { workflowId } : {}),
      ...(action ? { action: { contains: action, mode: 'insensitive' } } : {}),
      ...(actorType ? { actorType } : {}),
      ...(resourceType ? { resourceType } : {}),
      ...(from || to
        ? {
            createdAt: {
              ...(from ? { gte: from } : {}),
              ...(to ? { lte: to } : {}),
            },
          }
        : {}),
      ...(search
        ? {
            OR: [
              { action: { contains: search, mode: 'insensitive' } },
              { actorLabel: { contains: search, mode: 'insensitive' } },
              { resourceType: { contains: search, mode: 'insensitive' } },
              { resourceId: { contains: search, mode: 'insensitive' } },
              { traceId: { contains: search, mode: 'insensitive' } },
            ],
          }
        : {}),
    };

    const [events, total] = await Promise.all([
      prisma.auditLog.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        take: limit,
        skip: offset,
      }),
      prisma.auditLog.count({ where }),
    ]);

    sendSuccess(res, events, 200, { total, limit, offset });
  },

  /**
   * Recomputes the SHA-256 hash chain across all PostgreSQL AuditLog rows.
   */
  async verify(_req: Request, res: Response) {
    const result = await verifyAuditChain();
    sendSuccess(res, {
      ...result,
      verifiedAt: new Date().toISOString(),
    });
  },

  /**
   * Returns the complete persisted execution trace for a single workflow.
   * Authorized for ADMIN, AUDITOR, APPROVER, or the OPERATOR who created it.
   */
  async getWorkflowTrace(req: Request, res: Response) {
    if (!req.user) throw new UnauthorizedError();
    const workflowId = String(req.params.workflowId);
    if (!isUuid(workflowId)) {
      throw new NotFoundError(`Workflow "${workflowId}" is not a persisted PostgreSQL UUID.`);
    }

    const workflow = await prisma.workflow.findUnique({
      where: { id: workflowId },
      include: {
        createdBy: { select: { id: true, name: true, email: true, role: true } },
        steps: { orderBy: { sequenceNo: 'asc' } },
        approvals: {
          orderBy: { createdAt: 'asc' },
          include: {
            requestedBy: { select: { id: true, name: true, role: true } },
            decidedBy: { select: { id: true, name: true, role: true } },
          },
        },
        checkpoints: { orderBy: { createdAt: 'asc' } },
        toolExecutions: { orderBy: [{ startedAt: 'asc' }, { attemptNo: 'asc' }] },
        compensationLogs: { orderBy: { createdAt: 'asc' } },
        auditLogs: { orderBy: { createdAt: 'asc' } },
      },
    });

    if (!workflow) {
      throw new NotFoundError(`Workflow "${workflowId}" not found.`);
    }

    const isPrivileged =
      req.user.role === UserRole.ADMIN ||
      req.user.role === UserRole.AUDITOR ||
      req.user.role === UserRole.APPROVER;

    const dbUserId = isPrivileged ? null : await resolveDbUserId(req.user);
    if (!isPrivileged && workflow.createdById !== dbUserId) {
      throw new ForbiddenError('You do not have permission to view this workflow execution trace.');
    }

    const activeStep =
      workflow.steps.find(
        (s) =>
          s.status === 'RUNNING' ||
          s.status === 'RETRYING' ||
          s.status === 'RECONCILING' ||
          s.status === 'AWAITING_APPROVAL',
      ) ??
      workflow.steps.find((s) => s.status === 'FAILED') ??
      null;

    const pendingApprovals = workflow.approvals.filter((a) => a.status === 'PENDING');
    const failedSteps = workflow.steps.filter((s) => s.status === 'FAILED');
    const completedSteps = workflow.steps.filter((s) => s.status === 'COMPLETED');

    const recoveryEvents = workflow.auditLogs.filter(
      (a) => a.action.includes('recover') || a.action.includes('reconcil'),
    );

    sendSuccess(res, {
      workflow: {
        id: workflow.id,
        traceId: workflow.traceId,
        title: workflow.title,
        userPrompt: workflow.userPrompt,
        status: workflow.status,
        riskLevel: workflow.riskLevel,
        maxRiskScore: workflow.maxRiskScore,
        planHash: workflow.planHash,
        planSummary: workflow.planSummary,
        modelName: workflow.modelName,
        requiresManualReview: workflow.requiresManualReview,
        failureReason: workflow.failureReason,
        version: workflow.version,
        createdBy: workflow.createdBy,
        startedAt: workflow.startedAt,
        completedAt: workflow.completedAt,
        createdAt: workflow.createdAt,
        updatedAt: workflow.updatedAt,
      },
      summary: {
        activeStepId: activeStep?.id ?? null,
        activeStepKey: activeStep?.stepKey ?? null,
        completedStepCount: completedSteps.length,
        totalStepCount: workflow.steps.length,
        pendingApprovalCount: pendingApprovals.length,
        failedStepCount: failedSteps.length,
        checkpointCount: workflow.checkpoints.length,
        toolExecutionCount: workflow.toolExecutions.length,
        compensationCount: workflow.compensationLogs.length,
        recoveryEventCount: recoveryEvents.length,
        auditEventCount: workflow.auditLogs.length,
        recoveryStatus:
          workflow.status === 'RECOVERING'
            ? 'RECOVERING'
            : workflow.requiresManualReview
              ? 'MANUAL_REVIEW_REQUIRED'
              : recoveryEvents.length > 0
                ? 'RECOVERED'
                : 'IDLE',
      },
      steps: workflow.steps,
      approvals: workflow.approvals,
      checkpoints: workflow.checkpoints,
      toolExecutions: workflow.toolExecutions,
      compensationLogs: workflow.compensationLogs,
      auditLogs: workflow.auditLogs,
    });
  },
};
