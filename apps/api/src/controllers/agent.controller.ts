import type { Request, Response } from 'express';
import { UnauthorizedError } from '../errors/app-error';
import { agentPlanner } from '../modules/agent/planner.service';
import { auditService } from '../services/audit.service';
import { sendSuccess } from '../utils/http';

export const agentController = {
  async plan(req: Request, res: Response) {
    if (!req.user) throw new UnauthorizedError();
    const { prompt } = req.body as { prompt: string };
    const result = await agentPlanner.planOnly(prompt);

    auditService.append({
      workflowId: null,
      actorType: 'AGENT',
      actorId: result.model,
      action: result.plan.clarificationNeeded
        ? 'agent.plan_clarification_requested'
        : 'agent.plan_preview_generated',
      resourceType: 'agent_plan',
      resourceId: req.requestId ?? 'preview',
      details: {
        requestedBy: req.user.userId,
        intentCategory: result.plan.intentCategory,
        stepCount: result.plan.steps.length,
        overallRiskLevel: result.plan.overallRiskLevel,
        missingInformation: result.plan.missingInformation,
        executedDirectly: false,
      },
    });

    sendSuccess(res, {
      ...result,
      executionMode: 'PLANNING_ONLY',
      note: 'Planning is strictly separated from execution. No tools were executed.',
    });
  },
};
