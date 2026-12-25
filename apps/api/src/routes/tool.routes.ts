import { Router } from 'express';
import { UserRole } from '@aegis/shared';
import { toolController } from '../controllers/tool.controller';
import { authenticate } from '../middleware/auth';
import { authorize } from '../middleware/authorize';
import { validate } from '../middleware/validate';
import { asyncHandler } from '../utils/http';
import {
  executeToolSchema,
  toolNameParamSchema,
  updateToolPolicySchema,
} from '../validators/schemas';

export const toolRouter = Router();

toolRouter.use(authenticate);

toolRouter.get('/', toolController.list);
toolRouter.get('/runtime', toolController.listRuntime);
toolRouter.post(
  '/execute',
  authorize(UserRole.ADMIN, UserRole.APPROVER, UserRole.OPERATOR),
  validate({ body: executeToolSchema }),
  asyncHandler(toolController.execute),
);
toolRouter.patch(
  '/:name/policy',
  authorize(UserRole.ADMIN),
  validate({ params: toolNameParamSchema, body: updateToolPolicySchema }),
  toolController.updatePolicy,
);
