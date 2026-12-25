import type { NextFunction, Request, Response } from 'express';
import { logger } from '../utils/logger';

export function requestLoggerMiddleware(req: Request, res: Response, next: NextFunction) {
  const start = Date.now();

  res.on('finish', () => {
    const durationMs = Date.now() - start;
    const context = {
      requestId: req.requestId,
      method: req.method,
      path: req.originalUrl,
      statusCode: res.statusCode,
      durationMs,
      userId: req.user?.userId,
      role: req.user?.role,
    };

    if (res.statusCode >= 500) {
      logger.error('HTTP request failed', context);
    } else if (res.statusCode >= 400) {
      logger.warn('HTTP request rejected', context);
    } else {
      logger.info('HTTP request completed', context);
    }
  });

  next();
}
