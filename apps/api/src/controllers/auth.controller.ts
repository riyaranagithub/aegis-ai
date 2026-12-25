import type { Request, Response } from 'express';
import { UnauthorizedError } from '../errors/app-error';
import { authService } from '../services/auth.service';
import { sendSuccess } from '../utils/http';

export const authController = {
  login(req: Request, res: Response) {
    const { email, password } = req.body as { email: string; password: string };
    const result = authService.login(email, password);
    sendSuccess(res, result);
  },

  register(req: Request, res: Response) {
    const result = authService.register(req.body);
    sendSuccess(res, result, 201);
  },

  me(req: Request, res: Response) {
    if (!req.user) throw new UnauthorizedError();
    const profile = authService.getProfile(req.user.userId);
    sendSuccess(res, profile);
  },
};
