import type { NextFunction, Request, Response } from 'express';
import type { ZodTypeAny } from 'zod';
import { ValidationError } from '../errors/app-error';

interface ValidationSchemas {
  body?: ZodTypeAny;
  query?: ZodTypeAny;
  params?: ZodTypeAny;
}

export function validate(schemas: ValidationSchemas) {
  return (req: Request, _res: Response, next: NextFunction) => {
    const issues: Array<{ location: string; path: string; message: string }> = [];

    if (schemas.params) {
      const parsed = schemas.params.safeParse(req.params);
      if (!parsed.success) {
        issues.push(
          ...parsed.error.issues.map((i) => ({
            location: 'params',
            path: i.path.join('.'),
            message: i.message,
          })),
        );
      } else {
        req.params = parsed.data as Request['params'];
      }
    }

    if (schemas.query) {
      const parsed = schemas.query.safeParse(req.query);
      if (!parsed.success) {
        issues.push(
          ...parsed.error.issues.map((i) => ({
            location: 'query',
            path: i.path.join('.'),
            message: i.message,
          })),
        );
      } else {
        req.query = parsed.data as Request['query'];
      }
    }

    if (schemas.body) {
      const parsed = schemas.body.safeParse(req.body);
      if (!parsed.success) {
        issues.push(
          ...parsed.error.issues.map((i) => ({
            location: 'body',
            path: i.path.join('.'),
            message: i.message,
          })),
        );
      } else {
        req.body = parsed.data;
      }
    }

    if (issues.length > 0) {
      next(new ValidationError('Request validation failed.', issues));
      return;
    }

    next();
  };
}
