import type { NextFunction, Request, Response } from 'express';
import { env } from '../config/env';
import { ForbiddenError } from '../errors/app-error';

const STATE_CHANGING_METHODS = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

/**
 * Defense-in-depth CSRF protection for APIs:
 * AEGIS AI uses explicit Authorization: Bearer JWT headers (not ambient cookies).
 * In addition, any browser-originated state-changing request carrying an Origin
 * header MUST match the explicit CORS allowlist.
 */
export function csrfOriginGuard(req: Request, _res: Response, next: NextFunction) {
  if (!STATE_CHANGING_METHODS.has(req.method.toUpperCase())) {
    next();
    return;
  }

  const origin = req.header('origin');
  if (!origin) {
    next();
    return;
  }

  const normalizedOrigin = origin.trim().replace(/\/+$/, '');
  const allowed = env.corsOrigins.some(
    (item) => item.trim().replace(/\/+$/, '') === normalizedOrigin,
  );

  if (!allowed) {
    next(new ForbiddenError(`Cross-origin state-changing request denied for "${origin}".`));
    return;
  }

  next();
}

/**
 * Prevents browsers and intermediate proxies from caching sensitive API payloads
 * (auth tokens, approval payloads, audit traces, payment metadata).
 */
export function noStoreHeaders(_req: Request, res: Response, next: NextFunction) {
  res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, private');
  res.setHeader('Pragma', 'no-cache');
  res.setHeader('Expires', '0');
  next();
}
