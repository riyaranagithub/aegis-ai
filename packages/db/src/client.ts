import { PrismaClient } from '@prisma/client';

/**
 * Runtime error thrown whenever application code attempts to mutate or delete
 * rows in the append-only AuditLog table.
 */
export class ImmutableAuditLogError extends Error {
  constructor(operation: string) {
    super(`AuditLog is append-only: operation "${operation}" is strictly forbidden.`);
    this.name = 'ImmutableAuditLogError';
  }
}

function createHardenedPrismaClient() {
  const baseClient = new PrismaClient({
    log: process.env.NODE_ENV === 'development' ? ['warn', 'error'] : ['error'],
  });

  // Application-level append-only enforcement for AuditLog
  return baseClient.$extends({
    name: 'aegis-append-only-audit-log',
    query: {
      auditLog: {
        async update() {
          throw new ImmutableAuditLogError('update');
        },
        async updateMany() {
          throw new ImmutableAuditLogError('updateMany');
        },
        async upsert() {
          throw new ImmutableAuditLogError('upsert');
        },
        async delete() {
          throw new ImmutableAuditLogError('delete');
        },
        async deleteMany() {
          throw new ImmutableAuditLogError('deleteMany');
        },
      },
    },
  });
}

export type AegisPrismaClient = ReturnType<typeof createHardenedPrismaClient>;

const globalForPrisma = globalThis as unknown as {
  aegisPrisma?: AegisPrismaClient;
};

export const prisma: AegisPrismaClient =
  globalForPrisma.aegisPrisma ?? createHardenedPrismaClient();

if (process.env.NODE_ENV !== 'production') {
  globalForPrisma.aegisPrisma = prisma;
}
