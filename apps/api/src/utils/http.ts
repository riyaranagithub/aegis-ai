import type { NextFunction, Request, RequestHandler, Response } from 'express';
import type { ApiResponse } from '@aegis/shared';

export function sendSuccess<T>(
  res: Response<ApiResponse<T>>,
  data: T,
  statusCode = 200,
  extraMeta?: Record<string, unknown>,
) {
  res.status(statusCode).json({
    data,
    meta: {
      requestId: res.locals.requestId as string | undefined,
      timestamp: new Date().toISOString(),
      ...extraMeta,
    },
    error: null,
  });
}

export function asyncHandler(
  fn: (req: Request, res: Response, next: NextFunction) => Promise<void> | void,
): RequestHandler {
  return (req, res, next) => {
    Promise.resolve(fn(req, res, next)).catch(next);
  };
}
