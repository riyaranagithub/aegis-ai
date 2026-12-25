import type { NextFunction, Request, Response } from 'express';
import { NotFoundError } from '../errors/app-error';

export function notFoundMiddleware(req: Request, _res: Response, next: NextFunction) {
  next(new NotFoundError(`Endpoint ${req.method} ${req.originalUrl} does not exist.`));
}
