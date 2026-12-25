import type { Request, Response } from 'express';
import { RecoveryManager } from '@aegis/orchestrator';
import { UnauthorizedError } from '../errors/app-error';
import { emitWorkflowSnapshot } from '../realtime/socket-server';
import { sendSuccess } from '../utils/http';

// Production wires real Razorpay / Resend lookup reconcilers here.
// By default without a live provider reconciler, uncertain outcomes fail closed
// to MANUAL_REVIEW_REQUIRED rather than blindly retrying payments or emails.
const recoveryManager = new RecoveryManager();

export const recoveryController = {
  async listInterrupted(_req: Request, res: Response) {
    const items = await recoveryManager.detectInterruptedWorkflows({ staleAfterMs: 60_000 });
    sendSuccess(res, items, 200, { total: items.length });
  },

  async getPlan(req: Request, res: Response) {
    const plan = await recoveryManager.buildRecoveryPlan(String(req.params.id));
    sendSuccess(res, plan);
  },

  async recover(req: Request, res: Response) {
    if (!req.user) throw new UnauthorizedError();
    const result = await recoveryManager.recover(String(req.params.id), req.user.userId);
    await emitWorkflowSnapshot(String(req.params.id), 'recovery.executed');
    sendSuccess(res, result);
  },
};
