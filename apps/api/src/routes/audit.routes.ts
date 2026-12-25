import { Router } from 'express';
import { UserRole } from '@aegis/shared';
import { auditController } from '../controllers/audit.controller';
import { authenticate } from '../middleware/auth';
import { authorize } from '../middleware/authorize';
import { asyncHandler } from '../utils/http';

export const auditRouter = Router();

auditRouter.use(authenticate);

// Strict read-only access: NO PUT/PATCH/DELETE endpoints exist for immutable audit logs.
auditRouter.get(
  '/workflows/:workflowId/trace',
  authorize(UserRole.ADMIN, UserRole.AUDITOR, UserRole.APPROVER, UserRole.OPERATOR),
  asyncHandler(auditController.getWorkflowTrace),
);

auditRouter.get(
  '/',
  authorize(UserRole.ADMIN, UserRole.AUDITOR),
  asyncHandler(auditController.list),
);

auditRouter.post(
  '/verify',
  authorize(UserRole.ADMIN, UserRole.AUDITOR),
  asyncHandler(auditController.verify),
);
