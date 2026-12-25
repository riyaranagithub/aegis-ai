import { randomBytes, scryptSync } from 'node:crypto';
import { ProviderMode, ReversibilityClass, ToolCategory, UserRole } from '@prisma/client';
import { prisma } from '../src/client';

function hashPassword(password: string): string {
  const salt = randomBytes(16).toString('hex');
  const derived = scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${derived}`;
}

async function seed() {
  const demoPasswordHash = hashPassword('AegisDemo!2026');

  const users = [
    { email: 'admin@aegis-demo.local', name: 'Siddharth Rao', role: UserRole.ADMIN },
    { email: 'approver@aegis-demo.local', name: 'Ananya Sharma', role: UserRole.APPROVER },
    { email: 'operator@aegis-demo.local', name: 'Rohan Mehta', role: UserRole.OPERATOR },
    { email: 'auditor@aegis-demo.local', name: 'Kavya Iyer', role: UserRole.AUDITOR },
  ];

  for (const u of users) {
    await prisma.user.upsert({
      where: { email: u.email },
      update: { name: u.name, role: u.role },
      create: { ...u, passwordHash: demoPasswordHash },
    });
  }

  const tools = [
    {
      name: 'order.lookup',
      displayName: 'Order Lookup Tool',
      provider: 'AEGIS Mock DB',
      category: ToolCategory.RECORD,
      description: 'Read-only order and invoice inspection with automatic PII masking.',
      reversibility: ReversibilityClass.COMPENSATABLE,
      baseRiskScore: 5,
      providerMode: ProviderMode.MOCK,
      isConnected: true,
      isEnabled: true,
    },
    {
      name: 'payment.refund',
      displayName: 'Payment Refund API',
      provider: 'AEGIS Simulator / Razorpay Test',
      category: ToolCategory.PAYMENT,
      description: 'Issues refunds with idempotency keys and human-in-the-loop approval gates.',
      reversibility: ReversibilityClass.SEMI_REVERSIBLE,
      baseRiskScore: 65,
      providerMode: ProviderMode.MOCK,
      isConnected: true,
      isEnabled: true,
    },
    {
      name: 'payment.charge',
      displayName: 'Payment Charge API',
      provider: 'AEGIS Simulator / Razorpay Test',
      category: ToolCategory.PAYMENT,
      description: 'Executes charges or credit batches with automatic refund compensation.',
      reversibility: ReversibilityClass.COMPENSATABLE,
      baseRiskScore: 70,
      compensationTool: 'payment.refund',
      providerMode: ProviderMode.MOCK,
      isConnected: true,
      isEnabled: true,
    },
    {
      name: 'email.send',
      displayName: 'Transactional Email API',
      provider: 'AEGIS Simulator / Resend',
      category: ToolCategory.COMMUNICATION,
      description: 'Sends outbound notifications; non-reversible once dispatched.',
      reversibility: ReversibilityClass.NON_REVERSIBLE,
      baseRiskScore: 35,
      providerMode: ProviderMode.MOCK,
      isConnected: true,
      isEnabled: true,
    },
    {
      name: 'ticket.create',
      displayName: 'Support Ticket Tool',
      provider: 'AEGIS Mock DB',
      category: ToolCategory.RECORD,
      description: 'Creates internal support or finance reconciliation tickets.',
      reversibility: ReversibilityClass.COMPENSATABLE,
      baseRiskScore: 15,
      providerMode: ProviderMode.MOCK,
      isConnected: true,
      isEnabled: true,
    },
    {
      name: 'slack.notify',
      displayName: 'Slack Alerts Webhook',
      provider: 'Slack',
      category: ToolCategory.NOTIFICATION,
      description: 'Posts operational alerts and manual review warnings to Slack.',
      reversibility: ReversibilityClass.NON_REVERSIBLE,
      baseRiskScore: 20,
      providerMode: ProviderMode.MOCK,
      isConnected: true,
      isEnabled: true,
    },
  ];

  for (const t of tools) {
    await prisma.connectedTool.upsert({
      where: { name: t.name },
      update: {
        displayName: t.displayName,
        description: t.description,
        baseRiskScore: t.baseRiskScore,
        reversibility: t.reversibility,
      },
      create: t,
    });
  }

  console.log('[aegis-db] Seeded 4 users and 6 connected tools.');
}

seed()
  .catch((err) => {
    console.error('[aegis-db] Seed failed:', err);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
