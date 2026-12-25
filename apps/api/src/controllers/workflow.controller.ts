import type { Request, Response } from 'express';
import type { RiskLevel, WorkflowStatus } from '@aegis/shared';
import { UnauthorizedError } from '../errors/app-error';
import { workflowService } from '../services/workflow.service';
import { sendSuccess } from '../utils/http';

export const workflowController = {
  async create(req: Request, res: Response) {
    if (!req.user) throw new UnauthorizedError();
    const { prompt } = req.body as { prompt: string };
    const result = await workflowService.createFromPrompt(prompt, req.user);
    sendSuccess(res, result, 201);
  },

  list(req: Request, res: Response) {
    const { status, riskLevel, search } = req.query as {
      status?: WorkflowStatus;
      riskLevel?: RiskLevel;
      search?: string;
    };
    const workflows = workflowService.list({ status, riskLevel, search });
    sendSuccess(res, workflows, 200, { total: workflows.length });
  },

  getById(req: Request, res: Response) {
    const workflow = workflowService.getById(String(req.params.id));
    sendSuccess(res, workflow);
  },

  getLogs(req: Request, res: Response) {
    const logs = workflowService.getLogs(String(req.params.id));
    sendSuccess(res, logs, 200, { total: logs.length });
  },
};
