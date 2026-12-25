import { prisma } from '@aegis/db';

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function isUuid(value: string | null | undefined): value is string {
  return typeof value === 'string' && UUID_REGEX.test(value);
}

/**
 * Resolves the real PostgreSQL `users.id` UUID for an authenticated principal.
 * Handles both native UUID JWT subjects and legacy in-memory demo IDs (e.g., `usr_operator_1`)
 * by falling back to a lookup by email.
 */
export async function resolveDbUserId(principal: {
  userId: string;
  email?: string;
}): Promise<string | null> {
  if (isUuid(principal.userId)) return principal.userId;
  if (!principal.email) return null;

  const user = await prisma.user.findUnique({
    where: { email: principal.email.toLowerCase() },
    select: { id: true },
  });
  return user?.id ?? null;
}
