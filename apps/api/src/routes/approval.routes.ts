import { Router } from 'express';
import { UserRole } from '@aegis/shared';
import { approvalController } from '../controllers/approval.controller';
import { authenticate } from '../middleware/auth';
import { authorize } from '../middleware/authorize';
import { validate } from '../middleware/validate';
import {
  approvalDecisionSchema,
  idParamSchema,
  listApprovalsQuerySchema,
} from '../validators/schemas';

export const approvalRouter = Router();

approvalRouter.use(authenticate);

approvalRouter.get(
  '/',
  authorize(UserRole.ADMIN, UserRole.APPROVER, UserRole.AUDITOR),
  validate({ query: listApprovalsQuerySchema }),
  approvalController.list,
);

approvalRouter.post(
  '/expire-sweep',
  authorize(UserRole.ADMIN, UserRole.APPROVER),
  approvalController.expireSweep,
);

approvalRouter.get(
  '/:id',
  authorize(UserRole.ADMIN, UserRole.APPROVER, UserRole.AUDITOR),
  validate({ params: idParamSchema }),
  approvalController.getById,
);

approvalRouter.post(
  '/:id/decision',
  authorize(UserRole.ADMIN, UserRole.APPROVER),
  validate({ params: idParamSchema, body: approvalDecisionSchema }),
  approvalController.decide,
);
