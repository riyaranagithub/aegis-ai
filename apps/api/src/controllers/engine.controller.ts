import type { Request, Response } from 'express';
import { UnauthorizedError } from '../errors/app-error';
import { engineApiService } from '../modules/engine/engine.service';
import type { EngineStepPlanInput } from '@aegis/orchestrator';
import { sendSuccess } from '../utils/http';

export const engineController = {
  async create(req: Request, res: Response) {
    if (!req.user) throw new UnauthorizedError();
    const body = req.body as {
      title: string;
      userPrompt: string;
      idempotencyKey?: string;
      steps: EngineStepPlanInput[];
    };
    const wf = await engineApiService.create({
      title: body.title,
      userPrompt: body.userPrompt,
      actorEmail: req.user.email,
      idempotencyKey: body.idempotencyKey,
      steps: body.steps,
    });
    sendSuccess(res, wf, 201);
  },

  async list(_req: Request, res: Response) {
    const items = await engineApiService.list();
    sendSuccess(res, items, 200, { total: items.length });
  },

  async getById(req: Request, res: Response) {
    const wf = await engineApiService.getById(String(req.params.id));
    sendSuccess(res, wf);
  },

  async run(req: Request, res: Response) {
    const wf = await engineApiService.run(String(req.params.id));
    sendSuccess(res, wf);
  },

  async resume(req: Request, res: Response) {
    const wf = await engineApiService.resume(String(req.params.id));
    sendSuccess(res, wf);
  },

  async pause(req: Request, res: Response) {
    if (!req.user) throw new UnauthorizedError();
    const wf = await engineApiService.pause(String(req.params.id), req.user.userId);
    sendSuccess(res, wf);
  },

  async cancel(req: Request, res: Response) {
    if (!req.user) throw new UnauthorizedError();
    const wf = await engineApiService.cancel(String(req.params.id), req.user.userId);
    sendSuccess(res, wf);
  },

  async recover(req: Request, res: Response) {
    if (!req.user) throw new UnauthorizedError();
    const wf = await engineApiService.recover(String(req.params.id), req.user.userId);
    sendSuccess(res, wf);
  },
};
