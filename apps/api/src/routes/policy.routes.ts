import { Router } from 'express';
import { UserRole } from '@aegis/shared';
import { policyController } from '../controllers/policy.controller';
import { authenticate } from '../middleware/auth';
import { authorize } from '../middleware/authorize';
import { validate } from '../middleware/validate';
import { evaluatePolicySchema, updatePolicyConfigSchema } from '../validators/schemas';

export const policyRouter = Router();

policyRouter.use(authenticate);

policyRouter.get('/rules', policyController.listRules);
policyRouter.get('/config', policyController.getConfig);
policyRouter.patch(
  '/config',
  authorize(UserRole.ADMIN),
  validate({ body: updatePolicyConfigSchema }),
  policyController.updateConfig,
);
policyRouter.post('/evaluate', validate({ body: evaluatePolicySchema }), policyController.evaluate);
