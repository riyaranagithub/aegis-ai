import type { Request, Response } from 'express';
import { UnauthorizedError } from '../errors/app-error';
import { toolRunnerService } from '../modules/tools/tool-runner.service';
import { toolService } from '../services/tool.service';
import { sendSuccess } from '../utils/http';

export const toolController = {
  list(_req: Request, res: Response) {
    const tools = toolService.list();
    sendSuccess(res, tools, 200, { total: tools.length });
  },

  listRuntime(_req: Request, res: Response) {
    const tools = toolRunnerService.listRuntimeTools();
    sendSuccess(res, tools, 200, { total: tools.length });
  },

  async execute(req: Request, res: Response) {
    if (!req.user) throw new UnauthorizedError();
    const body = req.body as {
      toolName: string;
      arguments: Record<string, unknown>;
      workflowId?: string;
      stepId?: string;
      approvalId?: string;
      idempotencyKey?: string;
    };

    const result = await toolRunnerService.execute({
      toolName: body.toolName,
      arguments: body.arguments,
      actor: req.user,
      workflowId: body.workflowId,
      stepId: body.stepId,
      approvalId: body.approvalId,
      idempotencyKey: body.idempotencyKey,
      requestId: req.requestId,
    });

    if (result.ok) {
      sendSuccess(res, result, 200);
      return;
    }

    const statusMap: Record<string, number> = {
      TOOL_NOT_FOUND: 404,
      TOOL_DISABLED: 403,
      VALIDATION_ERROR: 400,
      PERMISSION_DENIED: 403,
      APPROVAL_REQUIRED: 403,
      NOT_FOUND: 404,
      BUSINESS_ERROR: 409,
      INTERNAL_ERROR: 500,
    };
    const statusCode = statusMap[result.error?.code ?? 'INTERNAL_ERROR'] ?? 400;

    res.status(statusCode).json({
      data: result,
      meta: {
        requestId: req.requestId,
        timestamp: new Date().toISOString(),
      },
      error: result.error,
    });
  },

  updatePolicy(req: Request, res: Response) {
    if (!req.user) throw new UnauthorizedError();
    const { enabled } = req.body as { enabled: boolean };
    const updated = toolService.updateEnabled(String(req.params.name), enabled, req.user);
    sendSuccess(res, updated);
  },
};
