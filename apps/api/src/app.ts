import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import { API_PREFIX } from '@aegis/shared';
import { env } from './config/env';
import { errorHandlerMiddleware } from './middleware/error-handler';
import { notFoundMiddleware } from './middleware/not-found';
import { apiRateLimiter } from './middleware/rate-limit';
import { requestIdMiddleware } from './middleware/request-id';
import { requestLoggerMiddleware } from './middleware/request-logger';
import { csrfOriginGuard, noStoreHeaders } from './middleware/security-headers';
import { agentRouter } from './routes/agent.routes';
import { approvalRouter } from './routes/approval.routes';
import { auditRouter } from './routes/audit.routes';
import { authRouter } from './routes/auth.routes';
import { compensationRouter } from './routes/compensation.routes';
import { emailRouter } from './routes/email.routes';
import { engineRouter } from './routes/engine.routes';
import { healthRouter } from './routes/health';
import { monitoringRouter } from './routes/monitoring.routes';
import { paymentsRouter } from './routes/payments.routes';
import { policyRouter } from './routes/policy.routes';
import { recoveryRouter } from './routes/recovery.routes';
import { reliabilityRouter } from './routes/reliability.routes';
import { toolRouter } from './routes/tool.routes';
import { workflowRouter } from './routes/workflow.routes';

export const createApp = () => {
  const app = express();

  app.disable('x-powered-by');
  app.use(requestIdMiddleware);
  app.use(requestLoggerMiddleware);
  app.use(
    helmet({
      contentSecurityPolicy: {
        directives: {
          defaultSrc: ["'none'"],
          frameAncestors: ["'none'"],
          baseUri: ["'none'"],
        },
      },
      hsts: {
        maxAge: 31_536_000,
        includeSubDomains: true,
        preload: true,
      },
      frameguard: { action: 'deny' },
      referrerPolicy: { policy: 'no-referrer' },
      noSniff: true,
    }),
  );
  app.use(noStoreHeaders);
  app.use(
    cors({
      origin: env.corsOrigins,
      credentials: true,
    }),
  );
  app.use(csrfOriginGuard);
  app.use(express.json({ limit: '1mb' }));
  app.use(apiRateLimiter);

  // Public health check endpoints
  app.use('/health', healthRouter);
  app.use(`${API_PREFIX}/health`, healthRouter);

  // REST API v1 routes (thin routers -> controllers -> services)
  app.use(`${API_PREFIX}/auth`, authRouter);
  app.use(`${API_PREFIX}/agent`, agentRouter);
  app.use(`${API_PREFIX}/engine`, engineRouter);
  app.use(`${API_PREFIX}/workflows`, workflowRouter);
  app.use(`${API_PREFIX}/approvals`, approvalRouter);
  app.use(`${API_PREFIX}/audit`, auditRouter);
  app.use(`${API_PREFIX}/compensation`, compensationRouter);
  app.use(`${API_PREFIX}/emails`, emailRouter);
  app.use(`${API_PREFIX}/monitoring`, monitoringRouter);
  app.use(`${API_PREFIX}/payments`, paymentsRouter);
  app.use(`${API_PREFIX}/policies`, policyRouter);
  app.use(`${API_PREFIX}/recovery`, recoveryRouter);
  app.use(`${API_PREFIX}/reliability`, reliabilityRouter);
  app.use(`${API_PREFIX}/tools`, toolRouter);

  // 404 & centralized error handling
  app.use(notFoundMiddleware);
  app.use(errorHandlerMiddleware);

  return app;
};
