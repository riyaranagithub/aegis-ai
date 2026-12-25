import { randomUUID } from 'node:crypto';
import jwt, { type SignOptions } from 'jsonwebtoken';
import { UserRole } from '@aegis/shared';
import { env } from '../config/env';
import { db } from '../db';
import type { UserRecord } from '../db/types';
import { ConflictError, UnauthorizedError } from '../errors/app-error';
import { hashPassword, verifyPassword } from '../utils/crypto';
import { auditService } from './audit.service';

export interface AuthResponse {
  accessToken: string;
  user: {
    id: string;
    email: string;
    name: string;
    role: UserRole;
  };
}

function signAccessToken(user: UserRecord): string {
  const options: SignOptions = {
    algorithm: 'HS256',
    expiresIn: env.jwtExpiresIn as SignOptions['expiresIn'],
    issuer: 'aegis-ai-api',
    audience: 'aegis-ai-client',
  };
  return jwt.sign(
    {
      sub: user.id,
      email: user.email,
      name: user.name,
      role: user.role,
    },
    env.jwtAccessSecret,
    options,
  );
}

export class AuthService {
  public login(email: string, password: string): AuthResponse {
    const user = db.memory.findUserByEmail(email);
    if (!user || !user.isActive || !verifyPassword(password, user.passwordHash)) {
      throw new UnauthorizedError('Invalid email or password.');
    }

    auditService.append({
      workflowId: null,
      actorType: 'USER',
      actorId: user.id,
      action: 'auth.login',
      resourceType: 'user',
      resourceId: user.id,
      details: { role: user.role },
    });

    return {
      accessToken: signAccessToken(user),
      user: { id: user.id, email: user.email, name: user.name, role: user.role },
    };
  }

  public register(params: {
    name: string;
    email: string;
    password: string;
    role?: UserRole;
  }): AuthResponse {
    if (db.memory.findUserByEmail(params.email)) {
      throw new ConflictError('An account with this email already exists.');
    }

    // Never allow self-registration privilege escalation (only OPERATOR or VIEWER allowed).
    const safeRole = params.role === UserRole.VIEWER ? UserRole.VIEWER : UserRole.OPERATOR;

    const user: UserRecord = {
      id: `usr_${randomUUID().replace(/-/g, '').slice(0, 10)}`,
      email: params.email.toLowerCase(),
      name: params.name,
      role: safeRole,
      passwordHash: hashPassword(params.password),
      isActive: true,
      createdAt: new Date().toISOString(),
    };

    db.memory.addUser(user);

    auditService.append({
      workflowId: null,
      actorType: 'USER',
      actorId: user.id,
      action: 'auth.register',
      resourceType: 'user',
      resourceId: user.id,
      details: { role: user.role },
    });

    return {
      accessToken: signAccessToken(user),
      user: { id: user.id, email: user.email, name: user.name, role: user.role },
    };
  }

  public getProfile(userId: string) {
    const user = db.memory.findUserById(userId);
    if (!user) {
      throw new UnauthorizedError('Authenticated user not found.');
    }
    return { id: user.id, email: user.email, name: user.name, role: user.role };
  }
}

export const authService = new AuthService();
