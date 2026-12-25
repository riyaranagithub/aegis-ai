import { Router } from 'express';
import { UserRole } from '@aegis/shared';
import { engineController } from '../controllers/engine.controller';
import { authenticate } from '../middleware/auth';
import { authorize } from '../middleware/authorize';
import { asyncHandler } from '../utils/http';

export const engineRouter = Router();

engineRouter.use(authenticate);

engineRouter.post(
  '/workflows',
  authorize(UserRole.ADMIN, UserRole.OPERATOR),
  asyncHandler(engineController.create),
);
engineRouter.get('/workflows', asyncHandler(engineController.list));
engineRouter.get('/workflows/:id', asyncHandler(engineController.getById));
engineRouter.post(
  '/workflows/:id/run',
  authorize(UserRole.ADMIN, UserRole.OPERATOR, UserRole.APPROVER),
  asyncHandler(engineController.run),
);
engineRouter.post(
  '/workflows/:id/resume',
  authorize(UserRole.ADMIN, UserRole.OPERATOR, UserRole.APPROVER),
  asyncHandler(engineController.resume),
);
engineRouter.post(
  '/workflows/:id/pause',
  authorize(UserRole.ADMIN, UserRole.OPERATOR),
  asyncHandler(engineController.pause),
);
engineRouter.post(
  '/workflows/:id/cancel',
  authorize(UserRole.ADMIN, UserRole.OPERATOR),
  asyncHandler(engineController.cancel),
);
engineRouter.post(
  '/workflows/:id/recover',
  authorize(UserRole.ADMIN, UserRole.APPROVER),
  asyncHandler(engineController.recover),
);
