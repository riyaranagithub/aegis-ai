import type { Request, Response } from 'express';
import type { ApprovalStatus } from '@aegis/shared';
import { UnauthorizedError } from '../errors/app-error';
import { emitApprovalEvent } from '../realtime/socket-server';
import { approvalService } from '../services/approval.service';
import { sendSuccess } from '../utils/http';

export const approvalController = {
  list(req: Request, res: Response) {
    const { status } = req.query as { status?: ApprovalStatus };
    const items = approvalService.list(status);
    sendSuccess(res, items, 200, { total: items.length });
  },

  getById(req: Request, res: Response) {
    const item = approvalService.getById(String(req.params.id));
    sendSuccess(res, item);
  },

  decide(req: Request, res: Response) {
    if (!req.user) throw new UnauthorizedError();
    const { decision, note, expectedVersion, planHash, actionPayloadHash } = req.body as {
      decision: 'APPROVE' | 'REJECT';
      note?: string;
      expectedVersion?: number;
      planHash?: string;
      actionPayloadHash?: string;
    };
    const result = approvalService.decide({
      id: String(req.params.id),
      actor: req.user,
      decision,
      note,
      expectedVersion,
      planHash,
      actionPayloadHash,
    });
    emitApprovalEvent({
      approvalId: result.approval.id,
      workflowId: result.approval.workflowId,
      stepId: result.approval.stepId,
      status: result.approval.status,
      riskLevel: result.approval.riskLevel,
      toolName: result.approval.toolName,
      decisionNote: result.approval.decisionNote,
      decidedAt: result.approval.decidedAt,
    });
    sendSuccess(res, result);
  },

  expireSweep(_req: Request, res: Response) {
    const result = approvalService.expireStaleApprovals();
    sendSuccess(res, result);
  },
};
