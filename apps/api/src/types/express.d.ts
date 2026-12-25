import type { UserRole } from '@aegis/shared';

export interface AuthPrincipal {
  userId: string;
  email: string;
  name: string;
  role: UserRole;
  authType: 'jwt' | 'api_key';
}

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    interface Request {
      user?: AuthPrincipal;
      requestId?: string;
    }
  }
}
