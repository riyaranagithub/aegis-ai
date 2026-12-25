import { UserRole } from '@aegis/shared';
import { env } from '../config/env';
import { workflowService } from '../services/workflow.service';
import { logger } from '../utils/logger';
import { db } from './index';

let seeded = false;

/**
 * Seeds realistic pending approval workflows once at startup in memory mode
 * so the Approval Centre demonstrates live backend-enforced gates immediately.
 */
export async function seedRuntimeDemoWorkflows(): Promise<void> {
  if (seeded || env.databaseMode !== 'memory' || !env.demoMode) return;
  if (db.memory.workflows.size > 0) return;

  seeded = true;
  const operator = db.memory.findUserByEmail('operator@aegis-demo.local');
  if (!operator) return;

  const principal = {
    userId: operator.id,
    email: operator.email,
    name: operator.name,
    role: UserRole.OPERATOR,
    authType: 'jwt' as const,
  };

  await workflowService.createFromPrompt(
    'Refund ₹2,000 for order #1024 and send a confirmation email.',
    principal,
  );
  await workflowService.createFromPrompt(
    'Issue ₹15,000 credit across 6 VIP accounts and notify #ops-alerts.',
    principal,
  );

  logger.info('Seeded runtime pending approval workflows', {
    workflows: db.memory.workflows.size,
    approvals: db.memory.approvals.size,
  });
}
