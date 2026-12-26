import { prisma } from '@aegis/db';
import { env } from '../config/env';
import { memoryDb } from './memory-store';

export interface DatabaseHealth {
  mode: 'memory' | 'postgres';
  status: 'connected' | 'disconnected' | 'not_configured';
  latencyMs?: number;
  details: string;
}

/**
 * Database layer facade with real PostgreSQL readiness probing (`SELECT 1`).
 */
export const db = {
  memory: memoryDb,

  async checkHealth(): Promise<DatabaseHealth> {
    if (!env.databaseUrlConfigured) {
      if (env.databaseMode === 'postgres') {
        return {
          mode: 'postgres',
          status: 'not_configured',
          details: 'DATABASE_URL is missing.',
        };
      }
      return {
        mode: 'memory',
        status: 'connected',
        details: `In-memory store active (${memoryDb.users.size} seeded users, ${memoryDb.workflows.size} workflows).`,
      };
    }

    const startedAt = Date.now();
    try {
      await prisma.$queryRaw`SELECT 1`;
      return {
        mode: 'postgres',
        status: 'connected',
        latencyMs: Date.now() - startedAt,
        details: 'PostgreSQL reachable via Prisma.',
      };
    } catch (err) {
      return {
        mode: 'postgres',
        status: 'disconnected',
        latencyMs: Date.now() - startedAt,
        details: err instanceof Error ? err.message : 'PostgreSQL health check failed.',
      };
    }
  },
};
