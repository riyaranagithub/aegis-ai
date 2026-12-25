import { Router } from 'express';
import { monitoringController } from '../controllers/monitoring.controller';
import { authenticate } from '../middleware/auth';
import { asyncHandler } from '../utils/http';

export const monitoringRouter = Router();

monitoringRouter.use(authenticate);
monitoringRouter.get('/live-summary', asyncHandler(monitoringController.liveSummary));
