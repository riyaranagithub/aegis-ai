import { Router } from 'express';
import { UserRole } from '@aegis/shared';
import { compensationController } from '../controllers/compensation.controller';
import { authenticate } from '../middleware/auth';
import { authorize } from '../middleware/authorize';
import { asyncHandler } from '../utils/http';

export const compensationRouter = Router();

compensationRouter.use(authenticate);

compensationRouter.get(
  '/workflows/:id/availability',
  authorize(UserRole.ADMIN, UserRole.APPROVER, UserRole.OPERATOR, UserRole.AUDITOR),
  asyncHandler(compensationController.availability),
);

compensationRouter.post(
  '/workflows/:id/execute',
  authorize(UserRole.ADMIN, UserRole.APPROVER),
  asyncHandler(compensationController.execute),
);
