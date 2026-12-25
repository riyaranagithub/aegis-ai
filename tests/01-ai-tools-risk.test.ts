import { createRequire } from 'node:module';
import { describe, expect, it } from 'vitest';

const require = createRequire(import.meta.url);
const {
  buildDeterministicPlan,
  validateExecutionPlan,
  GeminiOutputValidationError,
} = require('@aegis/ai');
const { PolicyEngine } = require('@aegis/governance');
const {
  SafeToolRegistry,
  ToolExecutor,
  createPredefinedTools,
  MockToolDataStore,
} = require('@aegis/tools');

const ALLOWED_TOOLS = new Set([
  'order.lookup',
  'payment.verify',
  'refund.check_eligibility',
  'refund.prepare',
  'approval.request',
  'payment.refund',
  'order.update_status',
  'email.prepare',
  'email.send',
  'workflow.record_result',
]);

describe('1. AI Plan Generation', () => {
  it('generates structured multi-step refund & email plan without inventing literals', () => {
    const prompt = 'Refund ₹2,000 for order #1024 and send a confirmation email.';
    const plan = buildDeterministicPlan(prompt, ALLOWED_TOOLS);

    expect(plan.clarificationNeeded).toBe(false);
    expect(plan.steps.length).toBeGreaterThanOrEqual(8);
    expect(plan.steps.some((s: { toolName: string }) => s.toolName === 'payment.refund')).toBe(true);
    expect(plan.steps.some((s: { toolName: string }) => s.toolName === 'email.send')).toBe(true);
    expect(
      plan.steps.some((s: { requiresApproval: boolean }) => s.requiresApproval === true),
    ).toBe(true);

    // Ensure no invented email/payment literal leaks into steps
    const serialized = JSON.stringify(plan.steps);
    expect(serialized).not.toMatch(/@[a-z0-9.-]+\.[a-z]{2,}/i);
  });

  it('requests clarification when critical refund info is missing', () => {
    const plan = buildDeterministicPlan('Please issue a refund right away.', ALLOWED_TOOLS);
    expect(plan.clarificationNeeded).toBe(true);
    expect(plan.missingInformation.length).toBeGreaterThan(0);
  });
});

describe('2. Invalid AI Output Rejection', () => {
  it('rejects unknown/hallucinated tool names', () => {
    const badPlan = {
      title: 'Hallucinated',
      userIntent: 'run shell',
      intentCategory: 'GENERAL_QUERY',
      extractedEntities: {},
      missingInformation: [],
      clarificationNeeded: false,
      clarificationQuestion: null,
      requiredTools: ['shell.exec'],
      overallRiskLevel: 'LOW',
      summary: 'bad',
      steps: [
        {
          stepKey: 'step_1',
          sequenceNo: 1,
          toolName: 'shell.exec',
          description: 'Execute arbitrary shell',
          arguments: { cmd: 'ls' },
          dependsOnKeys: [],
          riskLevel: 'LOW',
          requiresApproval: false,
          rationale: 'test',
        },
      ],
    };

    expect(() =>
      validateExecutionPlan({
        plan: badPlan,
        allowedToolNames: ALLOWED_TOOLS,
        userPrompt: 'test',
      }),
    ).toThrow(GeminiOutputValidationError);
  });

  it('rejects cyclic DAG dependencies', () => {
    const cyclic = {
      title: 'Cycle',
      userIntent: 'cycle',
      intentCategory: 'GENERAL_QUERY',
      extractedEntities: {},
      missingInformation: [],
      clarificationNeeded: false,
      clarificationQuestion: null,
      requiredTools: ['order.lookup'],
      overallRiskLevel: 'LOW',
      summary: 'cycle test',
      steps: [
        {
          stepKey: 'step_1',
          sequenceNo: 1,
          toolName: 'order.lookup',
          description: 'A',
          arguments: {},
          dependsOnKeys: ['step_2'],
          riskLevel: 'LOW',
          requiresApproval: false,
          rationale: 'a',
        },
        {
          stepKey: 'step_2',
          sequenceNo: 2,
          toolName: 'order.lookup',
          description: 'B',
          arguments: {},
          dependsOnKeys: ['step_1'],
          riskLevel: 'LOW',
          requiresApproval: false,
          rationale: 'b',
        },
      ],
    };

    expect(() =>
      validateExecutionPlan({
        plan: cyclic,
        allowedToolNames: ALLOWED_TOOLS,
        userPrompt: 'test',
      }),
    ).toThrow(GeminiOutputValidationError);
  });

  it('rejects invented customer email literals not present in user prompt', () => {
    const invented = {
      title: 'Invented email',
      userIntent: 'email',
      intentCategory: 'SEND_EMAIL',
      extractedEntities: {},
      missingInformation: [],
      clarificationNeeded: false,
      clarificationQuestion: null,
      requiredTools: ['email.send'],
      overallRiskLevel: 'HIGH',
      summary: 'bad email',
      steps: [
        {
          stepKey: 'step_1',
          sequenceNo: 1,
          toolName: 'email.send',
          description: 'Send email',
          arguments: { to: 'invented@customer.com' },
          dependsOnKeys: [],
          riskLevel: 'HIGH',
          requiresApproval: true,
          rationale: 'test',
        },
      ],
    };

    expect(() =>
      validateExecutionPlan({
        plan: invented,
        allowedToolNames: ALLOWED_TOOLS,
        userPrompt: 'Send email to the customer for order 1024.',
      }),
    ).toThrow(GeminiOutputValidationError);
  });
});

describe('3. Tool Argument Validation & 4. Tool Execution', () => {
  it('validates strict Zod schemas and enforces approval gate before executeRefund/sendEmail', async () => {
    const store = new MockToolDataStore();
    const registry = new SafeToolRegistry(createPredefinedTools(store));
    const executor = new ToolExecutor({
      registry,
      approvalVerifier: ({ approvalId }) => ({
        valid: approvalId === 'apr_valid_1',
        approvalId,
        reason: approvalId === 'apr_valid_1' ? undefined : 'Approval missing or invalid.',
      }),
    });

    // Strict schema rejects unknown extra properties
    const badArgs = await executor.execute(
      'getOrderDetails',
      { orderId: '1024', maliciousInjected: true },
      { actorId: 'op_1', actorRole: 'OPERATOR' },
    );
    expect(badArgs.ok).toBe(false);
    expect(badArgs.error.code).toBe('VALIDATION_ERROR');

    // Read-only lookup succeeds
    const okOrder = await executor.execute(
      'getOrderDetails',
      { orderId: '1024' },
      { actorId: 'op_1', actorRole: 'OPERATOR' },
    );
    expect(okOrder.ok).toBe(true);

    // VIEWER cannot execute refund even with valid approval
    const viewerBlocked = await executor.execute(
      'executeRefund',
      { orderId: '1024', paymentId: 'pay_1024', amount: 2000, reason: 'Test' },
      { actorId: 'viewer_1', actorRole: 'VIEWER', approvalId: 'apr_valid_1' },
    );
    expect(viewerBlocked.ok).toBe(false);
    expect(viewerBlocked.error.code).toBe('PERMISSION_DENIED');

    // OPERATOR blocked without valid approval
    const noApproval = await executor.execute(
      'executeRefund',
      { orderId: '1024', paymentId: 'pay_1024', amount: 2000, reason: 'Test' },
      { actorId: 'op_1', actorRole: 'OPERATOR' },
    );
    expect(noApproval.ok).toBe(false);
    expect(noApproval.error.code).toBe('APPROVAL_REQUIRED');

    // Unknown tool rejected (prevents arbitrary code execution)
    const unknown = await executor.execute(
      'execShell',
      { cmd: 'whoami' },
      { actorId: 'admin_1', actorRole: 'ADMIN' },
    );
    expect(unknown.ok).toBe(false);
    expect(unknown.error.code).toBe('TOOL_NOT_FOUND');
  });
});

describe('5. Risk Classification & Policy Engine', () => {
  it('classifies LOW/HIGH/CRITICAL, denies unknown ops, and ignores LLM downgrade attempts', () => {
    const engine = new PolicyEngine();

    const readOrder = engine.evaluate({
      operation: 'getOrderDetails',
      actorRole: 'OPERATOR',
    });
    expect(readOrder.riskLevel).toBe('LOW');
    expect(readOrder.decision).toBe('AUTO_ALLOW');

    // LLM attempts to downgrade executeRefund to LOW -> backend ignores downgrade!
    const refund = engine.evaluate({
      operation: 'executeRefund',
      args: { amount: 2000 },
      actorRole: 'OPERATOR',
      llmSuggestedRisk: 'LOW',
    });
    expect(['HIGH', 'CRITICAL']).toContain(refund.riskLevel);
    expect(['REQUIRE_APPROVAL', 'REQUIRE_DUAL_APPROVAL']).toContain(refund.decision);

    // Unknown operation -> DENY by default
    const unknown = engine.evaluate({
      operation: 'dropDatabaseTables',
      actorRole: 'ADMIN',
    });
    expect(unknown.decision).toBe('DENY');
  });
});
