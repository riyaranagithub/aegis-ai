import type { NextFunction, Request, Response } from 'express';
import jwt from 'jsonwebtoken';
import { UserRole } from '@aegis/shared';
import { env } from '../config/env';
import { UnauthorizedError } from '../errors/app-error';
import { safeEqual } from '../utils/crypto';

interface JwtClaims {
  sub: string;
  email: string;
  name: string;
  role: UserRole;
}

function extractBearerToken(req: Request): string | null {
  const header = req.header('authorization');
  if (!header || !header.startsWith('Bearer ')) return null;
  const token = header.slice('Bearer '.length).trim();
  return token.length > 0 ? token : null;
}

export function authenticate(req: Request, _res: Response, next: NextFunction) {
  // 1. Optional timing-safe service API key for machine-to-machine calls
  const apiKey = req.header('x-api-key');
  if (apiKey && env.serviceApiKey) {
    if (safeEqual(apiKey, env.serviceApiKey)) {
      req.user = {
        userId: 'svc_api_key',
        email: 'service@aegis.internal',
        name: 'Service API Key',
        role: UserRole.ADMIN,
        authType: 'api_key',
      };
      next();
      return;
    }
    next(new UnauthorizedError('Invalid API key.'));
    return;
  }

  // 2. Bearer JWT verification
  const token = extractBearerToken(req);
  if (!token) {
    next(new UnauthorizedError('Missing Authorization Bearer token.'));
    return;
  }

  try {
    const decoded = jwt.verify(token, env.jwtAccessSecret, {
      algorithms: ['HS256'],
      issuer: 'aegis-ai-api',
      audience: 'aegis-ai-client',
    }) as JwtClaims;
    req.user = {
      userId: decoded.sub,
      email: decoded.email,
      name: decoded.name,
      role: decoded.role,
      authType: 'jwt',
    };
    next();
  } catch {
    next(new UnauthorizedError('Invalid or expired authentication token.'));
  }
}
