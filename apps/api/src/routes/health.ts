import { Router } from 'express';
import { healthController } from '../controllers/health.controller';
import { asyncHandler } from '../utils/http';

export const healthRouter = Router();

healthRouter.get('/', asyncHandler(healthController.readiness));
healthRouter.get('/live', healthController.liveness);
healthRouter.get('/ready', asyncHandler(healthController.readiness));
