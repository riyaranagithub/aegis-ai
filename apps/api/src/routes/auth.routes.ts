import { Router } from 'express';
import { authController } from '../controllers/auth.controller';
import { authenticate } from '../middleware/auth';
import { authRateLimiter } from '../middleware/rate-limit';
import { validate } from '../middleware/validate';
import { loginSchema, registerSchema } from '../validators/schemas';

export const authRouter = Router();

authRouter.post('/login', authRateLimiter, validate({ body: loginSchema }), authController.login);
authRouter.post(
  '/register',
  authRateLimiter,
  validate({ body: registerSchema }),
  authController.register,
);
authRouter.get('/me', authenticate, authController.me);
