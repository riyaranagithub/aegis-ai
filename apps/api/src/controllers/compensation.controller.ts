import type { Request, Response } from 'express';
import { CompensationEngine } from '@aegis/orchestrator';
import { UnauthorizedError } from '../errors/app-error';
import { safeToolRegistry } from '../modules/tools/tool-runner.service';
import { emitWorkflowSnapshot } from '../realtime/socket-server';
import { sendSuccess } from '../utils/http';

const compensationEngine = new CompensationEngine({
  executor: async (req) => {
    const registered = safeToolRegistry.get(req.compensationTool);
    if (registered && req.originalTool === 'updateOrderStatus' && req.previousState.status) {
      const out = await registered.tool.execute(
        {
          orderId: String(req.previousState.orderId ?? req.originalOutput.orderId ?? '1024'),
          status: String(req.previousState.status),
        },
        {
          actorId: 'compensation-engine',
          actorRole: 'ADMIN',
          workflowId: req.workflowId,
          stepId: req.stepId,
          idempotencyKey: req.idempotencyKey,
        },
      );
      return { output: { ...out, restoredFromPreviousState: true } };
    }

    return {
      output: {
        compensationTool: req.compensationTool,
        status: 'MOCK_COMPENSATION_EXECUTED',
        previousState: req.previousState,
        simulated: true,
      },
    };
  },
});

export const compensationController = {
  async availability(req: Request, res: Response) {
    const result = await compensationEngine.assessUndoAvailability(String(req.params.id));
    sendSuccess(res, result);
  },

  async execute(req: Request, res: Response) {
    if (!req.user) throw new UnauthorizedError();
    const body = (req.body ?? {}) as { reason?: string; approvedCompensationStepIds?: string[] };
    const result = await compensationEngine.compensateWorkflow({
      workflowId: String(req.params.id),
      actorId: req.user.userId,
      reason: body.reason ?? 'Authorized saga compensation request.',
      approvedCompensationStepIds: body.approvedCompensationStepIds,
    });
    await emitWorkflowSnapshot(String(req.params.id), 'compensation.executed');
    sendSuccess(res, result);
  },
};
