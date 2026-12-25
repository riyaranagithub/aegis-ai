import type { Server as HttpServer } from 'node:http';
import { prisma, redactAuditData, type AuditLog } from '@aegis/db';
import {
  AEGIS_REALTIME_EVENTS,
  UserRole,
  type RealtimeApprovalEvent,
  type RealtimeAuditLogEvent,
  type RealtimeWorkflowEvent,
} from '@aegis/shared';
import jwt from 'jsonwebtoken';
import { Server, type Socket } from 'socket.io';
import { env } from '../config/env';
import { logger } from '../utils/logger';
import { resolveDbUserId } from '../utils/resolve-db-user';

interface SocketUser {
  userId: string;
  email: string;
  name: string;
  role: UserRole;
}

interface JwtClaims {
  sub: string;
  email: string;
  name: string;
  role: UserRole;
}

let ioInstance: Server | null = null;

function isUuid(value: string): boolean {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value);
}

function extractSocketToken(socket: Socket): string | null {
  const authToken = socket.handshake.auth?.token;
  if (typeof authToken === 'string' && authToken.trim().length > 0) {
    return authToken.trim().replace(/^Bearer\s+/i, '');
  }
  const header = socket.handshake.headers.authorization;
  if (typeof header === 'string' && header.startsWith('Bearer ')) {
    const token = header.slice('Bearer '.length).trim();
    return token.length > 0 ? token : null;
  }
  return null;
}

function canViewGlobalMonitoring(role: UserRole): boolean {
  return role === UserRole.ADMIN || role === UserRole.AUDITOR || role === UserRole.APPROVER;
}

function canViewAuditStream(role: UserRole): boolean {
  return role === UserRole.ADMIN || role === UserRole.AUDITOR;
}

export function initSocketServer(httpServer: HttpServer): Server {
  const io = new Server(httpServer, {
    cors: {
      origin: env.corsOrigins,
      credentials: true,
    },
    transports: ['websocket', 'polling'],
  });

  // Authenticate every Socket.IO handshake via JWT
  io.use((socket, next) => {
    const token = extractSocketToken(socket);
    if (!token) {
      next(new Error('Authentication required: missing JWT token.'));
      return;
    }

    try {
      const decoded = jwt.verify(token, env.jwtAccessSecret, {
        algorithms: ['HS256'],
        issuer: 'aegis-ai-api',
        audience: 'aegis-ai-client',
      }) as JwtClaims;
      socket.data.user = {
        userId: decoded.sub,
        email: decoded.email,
        name: decoded.name,
        role: decoded.role,
      } satisfies SocketUser;
      next();
    } catch {
      next(new Error('Authentication failed: invalid or expired JWT token.'));
    }
  });

  io.on('connection', (socket) => {
    const user = socket.data.user as SocketUser;
    logger.info('Socket.IO client connected', {
      socketId: socket.id,
      userId: user.userId,
      role: user.role,
    });

    socket.on(AEGIS_REALTIME_EVENTS.SUBSCRIBE_MONITORING, () => {
      if (!canViewGlobalMonitoring(user.role)) {
        socket.emit(AEGIS_REALTIME_EVENTS.ACCESS_DENIED, {
          channel: 'global:monitoring',
          reason: 'Insufficient role for global workflow monitoring.',
        });
        return;
      }
      void socket.join('global:monitoring');
      socket.emit(AEGIS_REALTIME_EVENTS.SUBSCRIBED, { channel: 'global:monitoring' });
    });

    socket.on(AEGIS_REALTIME_EVENTS.SUBSCRIBE_AUDIT, () => {
      if (!canViewAuditStream(user.role)) {
        socket.emit(AEGIS_REALTIME_EVENTS.ACCESS_DENIED, {
          channel: 'audit:stream',
          reason: 'Audit stream access is restricted to ADMIN and AUDITOR roles.',
        });
        return;
      }
      void socket.join('audit:stream');
      socket.emit(AEGIS_REALTIME_EVENTS.SUBSCRIBED, { channel: 'audit:stream' });
    });

    socket.on(AEGIS_REALTIME_EVENTS.SUBSCRIBE_WORKFLOW, async (payload: { workflowId?: string }) => {
      const workflowId = typeof payload?.workflowId === 'string' ? payload.workflowId.trim() : '';
      if (!workflowId || !isUuid(workflowId)) {
        socket.emit(AEGIS_REALTIME_EVENTS.ACCESS_DENIED, {
          channel: `workflow:${workflowId}`,
          reason: 'Invalid workflow ID.',
        });
        return;
      }

      try {
        const wf = await prisma.workflow.findUnique({
          where: { id: workflowId },
          select: { id: true, createdById: true },
        });
        if (!wf) {
          socket.emit(AEGIS_REALTIME_EVENTS.ACCESS_DENIED, {
            channel: `workflow:${workflowId}`,
            reason: 'Workflow not found.',
          });
          return;
        }

        const dbUserId = canViewGlobalMonitoring(user.role)
          ? null
          : await resolveDbUserId(user);
        const allowed =
          canViewGlobalMonitoring(user.role) || (dbUserId !== null && wf.createdById === dbUserId);
        if (!allowed) {
          socket.emit(AEGIS_REALTIME_EVENTS.ACCESS_DENIED, {
            channel: `workflow:${workflowId}`,
            reason: 'You are not authorized to subscribe to this workflow.',
          });
          return;
        }

        const room = `workflow:${workflowId}`;
        void socket.join(room);
        socket.emit(AEGIS_REALTIME_EVENTS.SUBSCRIBED, { channel: room });

        // Immediately send the latest persisted snapshot from PostgreSQL
        await emitWorkflowSnapshot(workflowId, 'workflow.snapshot', socket);
      } catch (err) {
        logger.warn('Failed to authorize workflow subscription', {
          workflowId,
          error: err instanceof Error ? err.message : String(err),
        });
      }
    });

    socket.on(
      AEGIS_REALTIME_EVENTS.UNSUBSCRIBE_WORKFLOW,
      (payload: { workflowId?: string }) => {
        const workflowId = typeof payload?.workflowId === 'string' ? payload.workflowId.trim() : '';
        if (workflowId) {
          void socket.leave(`workflow:${workflowId}`);
        }
      },
    );

    socket.on('disconnect', (reason) => {
      logger.info('Socket.IO client disconnected', {
        socketId: socket.id,
        reason,
      });
    });
  });

  ioInstance = io;
  return io;
}

export function getConnectedSocketCount(): number {
  return ioInstance?.engine.clientsCount ?? 0;
}

/**
 * Re-reads the authoritative workflow state from PostgreSQL and broadcasts
 * a typed snapshot so real-time clients never receive ephemeral/unpersisted state.
 */
export async function emitWorkflowSnapshot(
  workflowId: string,
  eventType: string,
  targetSocket?: Socket,
): Promise<void> {
  if (!ioInstance && !targetSocket) return;
  if (!isUuid(workflowId)) return;

  try {
    const wf = await prisma.workflow.findUnique({
      where: { id: workflowId },
      include: {
        steps: { orderBy: { sequenceNo: 'asc' } },
        approvals: { where: { status: 'PENDING' }, select: { id: true } },
      },
    });
    if (!wf) return;

    const activeStepRow =
      wf.steps.find(
        (s) =>
          s.status === 'RUNNING' ||
          s.status === 'RETRYING' ||
          s.status === 'RECONCILING' ||
          s.status === 'AWAITING_APPROVAL',
      ) ??
      wf.steps.find((s) => s.status === 'FAILED') ??
      null;

    const snapshot: RealtimeWorkflowEvent = {
      eventType,
      workflowId: wf.id,
      traceId: wf.traceId,
      title: wf.title,
      status: wf.status,
      riskLevel: wf.riskLevel,
      maxRiskScore: wf.maxRiskScore,
      activeStep: activeStepRow
        ? {
            id: activeStepRow.id,
            stepKey: activeStepRow.stepKey,
            sequenceNo: activeStepRow.sequenceNo,
            toolName: activeStepRow.toolName,
            actionName: activeStepRow.actionName,
            status: activeStepRow.status,
            riskLevel: activeStepRow.riskLevel,
            riskScore: activeStepRow.riskScore,
            requiresApproval: activeStepRow.requiresApproval,
            attemptCount: activeStepRow.attemptCount,
            errorMessage: activeStepRow.errorMessage,
            startedAt: activeStepRow.startedAt?.toISOString() ?? null,
            completedAt: activeStepRow.completedAt?.toISOString() ?? null,
            failedAt: activeStepRow.failedAt?.toISOString() ?? null,
          }
        : null,
      completedStepCount: wf.steps.filter((s) => s.status === 'COMPLETED').length,
      totalStepCount: wf.steps.length,
      pendingApprovalCount: wf.approvals.length,
      failedStepCount: wf.steps.filter((s) => s.status === 'FAILED').length,
      requiresManualReview: wf.requiresManualReview,
      failureReason: wf.failureReason,
      version: wf.version,
      updatedAt: wf.updatedAt.toISOString(),
      emittedAt: new Date().toISOString(),
    };

    if (targetSocket) {
      targetSocket.emit(AEGIS_REALTIME_EVENTS.WORKFLOW_UPDATED, snapshot);
      return;
    }

    if (!ioInstance) return;
    ioInstance
      .to(`workflow:${workflowId}`)
      .to('global:monitoring')
      .emit(AEGIS_REALTIME_EVENTS.WORKFLOW_UPDATED, snapshot);

    if (eventType.includes('failed') || eventType.includes('error')) {
      ioInstance
        .to(`workflow:${workflowId}`)
        .to('global:monitoring')
        .emit(AEGIS_REALTIME_EVENTS.WORKFLOW_ERROR, snapshot);
    }
    if (eventType.includes('recover')) {
      ioInstance
        .to(`workflow:${workflowId}`)
        .to('global:monitoring')
        .emit(AEGIS_REALTIME_EVENTS.RECOVERY_UPDATED, snapshot);
    }
    if (eventType.includes('compensat')) {
      ioInstance
        .to(`workflow:${workflowId}`)
        .to('global:monitoring')
        .emit(AEGIS_REALTIME_EVENTS.COMPENSATION_UPDATED, snapshot);
    }
  } catch (err) {
    logger.warn('Failed to emit workflow snapshot', {
      workflowId,
      eventType,
      error: err instanceof Error ? err.message : String(err),
    });
  }
}

export function emitAuditEvent(record: AuditLog): void {
  if (!ioInstance) return;
  const payload: RealtimeAuditLogEvent = {
    id: record.id,
    workflowId: record.workflowId,
    actorId: record.actorId,
    actorType: record.actorType,
    actorLabel: record.actorLabel,
    action: record.action,
    resourceType: record.resourceType,
    resourceId: record.resourceId,
    traceId: record.traceId,
    details: (redactAuditData(record.details ?? {}) ?? {}) as Record<string, unknown>,
    prevHash: record.prevHash,
    eventHash: record.eventHash,
    createdAt: record.createdAt.toISOString(),
  };

  ioInstance.to('audit:stream').emit(AEGIS_REALTIME_EVENTS.AUDIT_LOG_CREATED, payload);
  if (record.workflowId) {
    ioInstance
      .to(`workflow:${record.workflowId}`)
      .emit(AEGIS_REALTIME_EVENTS.AUDIT_LOG_CREATED, payload);
  }
}

export function emitApprovalEvent(event: Omit<RealtimeApprovalEvent, 'emittedAt'>): void {
  if (!ioInstance) return;
  const payload: RealtimeApprovalEvent = {
    ...event,
    emittedAt: new Date().toISOString(),
  };

  ioInstance
    .to('global:monitoring')
    .to(`workflow:${event.workflowId}`)
    .emit(AEGIS_REALTIME_EVENTS.APPROVAL_UPDATED, payload);
}
