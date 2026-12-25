import { Router } from 'express';
import { UserRole } from '@aegis/shared';
import { emailController } from '../controllers/email.controller';
import { authenticate } from '../middleware/auth';
import { authorize } from '../middleware/authorize';
import { asyncHandler } from '../utils/http';

export const emailRouter = Router();

emailRouter.use(authenticate);

emailRouter.get('/status', emailController.getStatus);

emailRouter.post(
  '/prepare',
  authorize(UserRole.ADMIN, UserRole.APPROVER, UserRole.OPERATOR),
  asyncHandler(emailController.prepare),
);

// Sending external email is strictly restricted to ADMIN & APPROVER + PostgreSQL Approval!
emailRouter.post(
  '/send',
  authorize(UserRole.ADMIN, UserRole.APPROVER),
  asyncHandler(emailController.send),
);

emailRouter.get(
  '/:emailId/status',
  authorize(UserRole.ADMIN, UserRole.APPROVER, UserRole.OPERATOR, UserRole.AUDITOR),
  asyncHandler(emailController.deliveryStatus),
);
