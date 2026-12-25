import type { NextFunction, Request, Response } from 'express';
import type { ApiResponse } from '@aegis/shared';
import { env } from '../config/env';
import { AppError } from '../errors/app-error';
import { logger } from '../utils/logger';

export function errorHandlerMiddleware(
  err: Error,
  req: Request,
  res: Response<ApiResponse<null>>,
  _next: NextFunction,
) {
  const isAppError = err instanceof AppError;
  const statusCode = isAppError ? err.statusCode : 500;
  const code = isAppError ? err.code : 'INTERNAL_SERVER_ERROR';
  const message =
    isAppError || !env.isProduction ? err.message : 'An unexpected internal error occurred.';

  if (statusCode >= 500) {
    logger.error('Unhandled API error', {
      requestId: req.requestId,
      path: req.originalUrl,
      method: req.method,
      code,
      message: err.message,
      ...(env.isProduction ? {} : { stack: err.stack }),
    });
  }

  res.status(statusCode).json({
    data: null,
    meta: {
      requestId: res.locals.requestId as string | undefined,
      timestamp: new Date().toISOString(),
    },
    error: {
      code,
      message,
      ...(isAppError && err.details !== undefined ? { details: err.details } : {}),
    },
  });
}
