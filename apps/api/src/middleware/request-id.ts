import { randomUUID } from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';
import { HEADERS } from '@aegis/shared';

export function requestIdMiddleware(req: Request, res: Response, next: NextFunction) {
  const incoming = req.header(HEADERS.REQUEST_ID);
  const requestId =
    incoming && incoming.length <= 64
      ? incoming
      : `req_${randomUUID().replace(/-/g, '').slice(0, 16)}`;

  req.requestId = requestId;
  res.locals.requestId = requestId;
  res.setHeader(HEADERS.REQUEST_ID, requestId);
  next();
}
