import { createServer } from 'node:http';
import { registerAuditLogListener } from '@aegis/db';
import { createApp } from './app';
import { env } from './config/env';
import { seedRuntimeDemoWorkflows } from './db/seed-runtime';
import { emitAuditEvent, initSocketServer } from './realtime/socket-server';
import { logger } from './utils/logger';

const app = createApp();
const server = createServer(app);
const io = initSocketServer(server);
const unregisterAuditListener = registerAuditLogListener(emitAuditEvent);

server.listen(env.port, () => {
  void seedRuntimeDemoWorkflows();
  logger.info('AEGIS AI API server started', {
    port: env.port,
    databaseMode: env.databaseMode,
    aiMode: env.aiMode,
    geminiApiKeyConfigured: env.geminiApiKeyConfigured,
    corsOrigins: env.corsOrigins,
    blockSelfApproval: env.blockSelfApproval,
    realtimeEnabled: true,
  });
});

const shutdown = (signal: string) => {
  logger.info('Shutdown signal received', { signal });
  unregisterAuditListener();
  io.close(() => {
    server.close(() => {
      logger.info('HTTP & Socket.IO server closed cleanly');
      process.exit(0);
    });
  });
};

process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));
