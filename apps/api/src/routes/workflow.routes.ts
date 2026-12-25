import { Router } from 'express';
import { UserRole } from '@aegis/shared';
import { workflowController } from '../controllers/workflow.controller';
import { authenticate } from '../middleware/auth';
import { authorize } from '../middleware/authorize';
import { validate } from '../middleware/validate';
import { asyncHandler } from '../utils/http';
import {
  createWorkflowSchema,
  idParamSchema,
  listWorkflowsQuerySchema,
} from '../validators/schemas';

export const workflowRouter = Router();

workflowRouter.use(authenticate);

workflowRouter.post(
  '/',
  authorize(UserRole.ADMIN, UserRole.OPERATOR),
  validate({ body: createWorkflowSchema }),
  asyncHandler(workflowController.create),
);

workflowRouter.get('/', validate({ query: listWorkflowsQuerySchema }), workflowController.list);

workflowRouter.get('/:id', validate({ params: idParamSchema }), workflowController.getById);

workflowRouter.get('/:id/logs', validate({ params: idParamSchema }), workflowController.getLogs);
