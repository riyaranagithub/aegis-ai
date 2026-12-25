import { Router } from 'express';
import { UserRole } from '@aegis/shared';
import { agentController } from '../controllers/agent.controller';
import { authenticate } from '../middleware/auth';
import { authorize } from '../middleware/authorize';
import { validate } from '../middleware/validate';
import { asyncHandler } from '../utils/http';
import { createWorkflowSchema } from '../validators/schemas';

export const agentRouter = Router();

agentRouter.use(authenticate);

// Planning-only endpoint — strictly separated from execution.
agentRouter.post(
  '/plan',
  authorize(UserRole.ADMIN, UserRole.OPERATOR, UserRole.APPROVER),
  validate({ body: createWorkflowSchema }),
  asyncHandler(agentController.plan),
);
