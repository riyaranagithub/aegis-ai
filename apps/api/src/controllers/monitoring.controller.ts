import { prisma } from '@aegis/db';
import { UserRole } from '@aegis/shared';
import type { Request, Response } from 'express';
import { UnauthorizedError } from '../errors/app-error';
import { getConnectedSocketCount } from '../realtime/socket-server';
import { sendSuccess } from '../utils/http';
import { resolveDbUserId } from '../utils/resolve-db-user';

export const monitoringController = {
  async liveSummary(req: Request, res: Response) {
    if (!req.user) throw new UnauthorizedError();

    const isPrivileged =
      req.user.role === UserRole.ADMIN ||
      req.user.role === UserRole.AUDITOR ||
      req.user.role === UserRole.APPROVER;

    const dbUserId = isPrivileged ? null : await resolveDbUserId(req.user);

    // Non-privileged users with no matching PostgreSQL user row see empty counts safely
    if (!isPrivileged && !dbUserId) {
      sendSuccess(res, {
        totalWorkflows: 0,
        byStatus: {},
        activeCount: 0,
        waitingApprovalCount: 0,
        completedCount: 0,
        failedCount: 0,
        recoveringCount: 0,
        pendingApprovals: 0,
        recentErrors: [],
        totalAuditRecords: null,
        connectedSocketClients: getConnectedSocketCount(),
        capturedAt: new Date().toISOString(),
      });
      return;
    }

    const wfWhere = isPrivileged ? {} : { createdById: dbUserId! };

    const [
      statusCounts,
      pendingApprovals,
      recentErrors,
      recentAuditCount,
    ] = await Promise.all([
      prisma.workflow.groupBy({
        by: ['status'],
        where: wfWhere,
        _count: { status: true },
      }),
      prisma.approval.count({
        where: {
          status: 'PENDING',
          ...(isPrivileged ? {} : { requestedById: dbUserId! }),
        },
      }),
      prisma.workflowStep.findMany({
        where: {
          status: 'FAILED',
          ...(isPrivileged ? {} : { workflow: { createdById: dbUserId! } }),
        },
        orderBy: { failedAt: 'desc' },
        take: 10,
        select: {
          id: true,
          workflowId: true,
          stepKey: true,
          toolName: true,
          errorMessage: true,
          failedAt: true,
        },
      }),
      isPrivileged ? prisma.auditLog.count() : Promise.resolve(0),
    ]);

    const byStatus = Object.fromEntries(statusCounts.map((s) => [s.status, s._count.status]));
    const totalWorkflows = statusCounts.reduce((sum, s) => sum + s._count.status, 0);

    sendSuccess(res, {
      totalWorkflows,
      byStatus,
      activeCount: (byStatus.RUNNING ?? 0) + (byStatus.EXECUTING ?? 0) + (byStatus.RECOVERING ?? 0),
      waitingApprovalCount: (byStatus.WAITING_FOR_APPROVAL ?? 0) + (byStatus.AWAITING_APPROVAL ?? 0),
      completedCount: byStatus.COMPLETED ?? 0,
      failedCount: byStatus.FAILED ?? 0,
      recoveringCount: byStatus.RECOVERING ?? 0,
      pendingApprovals,
      recentErrors,
      totalAuditRecords: isPrivileged ? recentAuditCount : null,
      connectedSocketClients: getConnectedSocketCount(),
      capturedAt: new Date().toISOString(),
    });
  },
};
