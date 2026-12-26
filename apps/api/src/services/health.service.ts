import { env } from '../config/env';
import { db } from '../db';
import { agentPlanner } from '../modules/agent/planner.service';
import { getConnectedSocketCount } from '../realtime/socket-server';

export class HealthService {
  public getLiveness() {
    return {
      status: 'ok' as const,
      service: 'aegis-api',
      version: env.appVersion,
      environment: env.nodeEnv,
      uptimeSeconds: Math.floor(process.uptime()),
      timestamp: new Date().toISOString(),
    };
  }

  public async getReadiness() {
    const dbHealth = await db.checkHealth();
    const ready = dbHealth.status === 'connected';

    return {
      status: ready ? ('ok' as const) : ('degraded' as const),
      service: 'aegis-api',
      version: env.appVersion,
      environment: env.nodeEnv,
      uptimeSeconds: Math.floor(process.uptime()),
      timestamp: new Date().toISOString(),
      dependencies: {
        database: dbHealth,
        ai: agentPlanner.getProviderStatus(),
        redis: {
          configured: env.redisConfigured,
        },
        payments: {
          mode: env.razorpayMode,
          liveKeysBlocked: true,
        },
        email: {
          mode: env.resendMode,
        },
        realtime: {
          connectedSocketClients: getConnectedSocketCount(),
        },
      },
    };
  }
}

export const healthService = new HealthService();
