import { Router } from 'express';
import { UserRole } from '@aegis/shared';
import { reliabilityController } from '../controllers/reliability.controller';
import { authenticate } from '../middleware/auth';
import { authorize } from '../middleware/authorize';
import { asyncHandler } from '../utils/http';

export const reliabilityRouter = Router();

reliabilityRouter.use(authenticate);

reliabilityRouter.get(
  '/status',
  authorize(UserRole.ADMIN, UserRole.APPROVER, UserRole.AUDITOR),
  asyncHandler(reliabilityController.getStatus),
);

reliabilityRouter.get(
  '/idempotency',
  authorize(UserRole.ADMIN, UserRole.AUDITOR),
  asyncHandler(reliabilityController.listIdempotencyRecords),
);
