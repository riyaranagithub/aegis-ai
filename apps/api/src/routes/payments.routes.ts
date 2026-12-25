import { Router } from 'express';
import { UserRole } from '@aegis/shared';
import { paymentsController } from '../controllers/payments.controller';
import { authenticate } from '../middleware/auth';
import { authorize } from '../middleware/authorize';
import { asyncHandler } from '../utils/http';

export const paymentsRouter = Router();

paymentsRouter.use(authenticate);

paymentsRouter.get('/status', paymentsController.getStatus);

paymentsRouter.get(
  '/:paymentId',
  authorize(UserRole.ADMIN, UserRole.APPROVER, UserRole.OPERATOR, UserRole.AUDITOR),
  asyncHandler(paymentsController.lookup),
);

paymentsRouter.post(
  '/refunds/eligibility',
  authorize(UserRole.ADMIN, UserRole.APPROVER, UserRole.OPERATOR, UserRole.AUDITOR),
  asyncHandler(paymentsController.checkEligibility),
);

paymentsRouter.post(
  '/refunds/prepare',
  authorize(UserRole.ADMIN, UserRole.APPROVER, UserRole.OPERATOR),
  asyncHandler(paymentsController.prepareRefund),
);

// Sensitive execution strictly restricted to ADMIN & APPROVER AND independently checks PostgreSQL Approval!
paymentsRouter.post(
  '/refunds/execute',
  authorize(UserRole.ADMIN, UserRole.APPROVER),
  asyncHandler(paymentsController.executeRefund),
);

paymentsRouter.post(
  '/refunds/reconcile',
  authorize(UserRole.ADMIN, UserRole.APPROVER),
  asyncHandler(paymentsController.reconcileRefund),
);
