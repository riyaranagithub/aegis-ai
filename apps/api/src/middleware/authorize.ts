import type { NextFunction, Request, Response } from 'express';
import type { UserRole } from '@aegis/shared';
import { ForbiddenError, UnauthorizedError } from '../errors/app-error';

export function authorize(...allowedRoles: UserRole[]) {
  return (req: Request, _res: Response, next: NextFunction) => {
    if (!req.user) {
      next(new UnauthorizedError('Authentication required before authorization.'));
      return;
    }
    if (!allowedRoles.includes(req.user.role)) {
      next(new ForbiddenError(`Role "${req.user.role}" is not permitted to perform this action.`));
      return;
    }
    next();
  };
}
