import type { Request, Response } from 'express';
import { healthService } from '../services/health.service';
import { sendSuccess } from '../utils/http';

export const healthController = {
  liveness(_req: Request, res: Response) {
    sendSuccess(res, healthService.getLiveness());
  },

  async readiness(_req: Request, res: Response) {
    const result = await healthService.getReadiness();
    sendSuccess(res, result, result.status === 'ok' ? 200 : 503);
  },
};
