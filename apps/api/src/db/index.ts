import { env } from '../config/env';
import { memoryDb } from './memory-store';

export interface DatabaseHealth {
  mode: 'memory' | 'postgres';
  status: 'connected' | 'not_configured';
  details: string;
}

/**
 * Database layer facade. Currently runs on the in-memory repository for zero-config
 * startup while keeping a clean seam for Prisma + PostgreSQL in the persistence phase.
 */
export const db = {
  memory: memoryDb,

  async checkHealth(): Promise<DatabaseHealth> {
    if (env.databaseMode === 'postgres') {
      return {
        mode: 'postgres',
        status: env.databaseUrlConfigured ? 'connected' : 'not_configured',
        details: env.databaseUrlConfigured
          ? 'PostgreSQL URL configured (Prisma adapter pending Phase 1 migration).'
          : 'DATABASE_URL is missing.',
      };
    }

    return {
      mode: 'memory',
      status: 'connected',
      details: `In-memory store active (${memoryDb.users.size} seeded users, ${memoryDb.workflows.size} workflows).`,
    };
  },
};
