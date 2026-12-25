import { Router } from 'express';
import { UserRole } from '@aegis/shared';
import { recoveryController } from '../controllers/recovery.controller';
import { authenticate } from '../middleware/auth';
import { authorize } from '../middleware/authorize';
import { asyncHandler } from '../utils/http';

export const recoveryRouter = Router();

recoveryRouter.use(authenticate);

recoveryRouter.get(
  '/interrupted',
  authorize(UserRole.ADMIN, UserRole.APPROVER, UserRole.AUDITOR),
  asyncHandler(recoveryController.listInterrupted),
);
recoveryRouter.get(
  '/workflows/:id/plan',
  authorize(UserRole.ADMIN, UserRole.APPROVER, UserRole.AUDITOR, UserRole.OPERATOR),
  asyncHandler(recoveryController.getPlan),
);
recoveryRouter.post(
  '/workflows/:id/recover',
  authorize(UserRole.ADMIN, UserRole.APPROVER),
  asyncHandler(recoveryController.recover),
);
