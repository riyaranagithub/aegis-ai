import type { Request, Response } from 'express';
import type { RiskLevel } from '@aegis/shared';
import { UnauthorizedError } from '../errors/app-error';
import { policyService } from '../modules/governance/policy.service';
import { sendSuccess } from '../utils/http';

export const policyController = {
  listRules(_req: Request, res: Response) {
    const rules = policyService.listRules();
    sendSuccess(res, { config: policyService.getConfig(), rules }, 200, { total: rules.length });
  },

  getConfig(_req: Request, res: Response) {
    sendSuccess(res, policyService.getConfig());
  },

  updateConfig(req: Request, res: Response) {
    if (!req.user) throw new UnauthorizedError();
    const updated = policyService.updateConfig(req.body, req.user);
    sendSuccess(res, updated);
  },

  evaluate(req: Request, res: Response) {
    if (!req.user) throw new UnauthorizedError();
    const body = req.body as {
      operation: string;
      args: Record<string, unknown>;
      llmSuggestedRisk?: RiskLevel | null;
      workflowId?: string;
    };

    const result = policyService.evaluateAndAudit({
      operation: body.operation,
      actorRole: req.user.role,
      actorId: req.user.userId,
      args: body.args,
      llmSuggestedRisk: body.llmSuggestedRisk ?? null,
      workflowId: body.workflowId ?? null,
      resourceId: body.operation,
    });

    sendSuccess(res, result, result.allowed ? 200 : 403);
  },
};
