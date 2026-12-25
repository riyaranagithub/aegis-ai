import { ReversibilityClass, RiskLevel } from '@aegis/shared';

/**
 * Clearly identified mock service layer mirroring future backend REST API contracts.
 * Replace each mock call with fetch(`${clientConfig.apiUrl}${API_PREFIX}/...`)
 * once the Express API routes are implemented.
 */

export interface ServiceResult<T> {
  mode: 'MOCK';
  simulatedOnly: true;
  data: T | null;
  error: { code: string; message: string } | null;
}

export interface PlannedStepDraft {
  toolName: string;
  description: string;
  riskLevel: RiskLevel;
  riskScore: number;
  reversibility: ReversibilityClass;
  requiresApproval: boolean;
  inputPayload: Record<string, unknown>;
}

export interface GeneratedPlan {
  title: string;
  prompt: string;
  summary: string;
  steps: PlannedStepDraft[];
}

const wait = (ms: number) => new Promise((resolve) => window.setTimeout(resolve, ms));

export function buildSimulatedPlan(prompt: string): GeneratedPlan {
  const lower = prompt.toLowerCase();

  if (lower.includes('credit') || lower.includes('vip') || lower.includes('bulk')) {
    return {
      title: 'Simulated Bulk Credit & Ops Notification',
      prompt,
      summary:
        'Detected high-value multi-account financial action. Governance enforces CRITICAL risk floor and dual approval before any execution.',
      steps: [
        {
          toolName: 'order.lookup',
          description: 'Fetch eligible VIP accounts and verify active billing status.',
          riskLevel: RiskLevel.LOW,
          riskScore: 10,
          reversibility: ReversibilityClass.COMPENSATABLE,
          requiresApproval: false,
          inputPayload: { segment: 'VIP_IMPACTED', maxCount: 6 },
        },
        {
          toolName: 'payment.charge',
          description: 'Prepare ₹15,000 batch credit across selected VIP accounts.',
          riskLevel: RiskLevel.CRITICAL,
          riskScore: 92,
          reversibility: ReversibilityClass.COMPENSATABLE,
          requiresApproval: true,
          inputPayload: { batchCount: 6, totalAmountInr: 15000, currency: 'INR' },
        },
        {
          toolName: 'slack.notify',
          description: 'Post batch settlement summary to #ops-alerts channel.',
          riskLevel: RiskLevel.LOW,
          riskScore: 18,
          reversibility: ReversibilityClass.NON_REVERSIBLE,
          requiresApproval: false,
          inputPayload: { channel: '#ops-alerts', includeSummary: true },
        },
      ],
    };
  }

  if (lower.includes('invoice') || lower.includes('ticket')) {
    return {
      title: 'Simulated Invoice Lookup & Support Ticket',
      prompt,
      summary:
        'Read-only lookup and internal ticket creation fall within LOW risk auto-allow policy.',
      steps: [
        {
          toolName: 'order.lookup',
          description: 'Retrieve invoice details and verify settlement mismatch.',
          riskLevel: RiskLevel.LOW,
          riskScore: 7,
          reversibility: ReversibilityClass.COMPENSATABLE,
          requiresApproval: false,
          inputPayload: { invoiceRef: 'INV-9901' },
        },
        {
          toolName: 'ticket.create',
          description: 'Create finance reconciliation ticket with masked metadata.',
          riskLevel: RiskLevel.LOW,
          riskScore: 15,
          reversibility: ReversibilityClass.COMPENSATABLE,
          requiresApproval: false,
          inputPayload: { queue: 'FINANCE_OPS', priority: 'MEDIUM' },
        },
      ],
    };
  }

  return {
    title: 'Simulated Refund & Customer Apology Workflow',
    prompt,
    summary:
      'Detected financial refund and external email. Governance assigns HIGH risk to payment.refund and pauses at a human approval gate.',
    steps: [
      {
        toolName: 'order.lookup',
        description: 'Validate order record, payment reference, and masked customer email.',
        riskLevel: RiskLevel.LOW,
        riskScore: 8,
        reversibility: ReversibilityClass.COMPENSATABLE,
        requiresApproval: false,
        inputPayload: { orderId: 'ORD-4821' },
      },
      {
        toolName: 'payment.refund',
        description: 'Prepare ₹2,500 refund request with deterministic idempotency key.',
        riskLevel: RiskLevel.HIGH,
        riskScore: 76,
        reversibility: ReversibilityClass.SEMI_REVERSIBLE,
        requiresApproval: true,
        inputPayload: { paymentId: 'pay_mock_8812', amountInr: 2500, reason: 'Customer request' },
      },
      {
        toolName: 'email.send',
        description: 'Queue refund confirmation and apology email via Email adapter.',
        riskLevel: RiskLevel.MEDIUM,
        riskScore: 42,
        reversibility: ReversibilityClass.NON_REVERSIBLE,
        requiresApproval: false,
        inputPayload: { to: 'r***@example.com', template: 'refund_apology_v2' },
      },
    ],
  };
}

export const mockApiService = {
  async fetchSnapshot(options?: { simulateError?: boolean }): Promise<ServiceResult<string>> {
    await wait(550);
    if (options?.simulateError) {
      return {
        mode: 'MOCK',
        simulatedOnly: true,
        data: null,
        error: {
          code: 'MOCK_NETWORK_ERROR',
          message:
            'Simulated API failure: control plane did not respond within timeout. Retry or inspect connectivity.',
        },
      };
    }
    return {
      mode: 'MOCK',
      simulatedOnly: true,
      data: new Date().toISOString(),
      error: null,
    };
  },

  async generatePlan(
    prompt: string,
    options?: { simulateError?: boolean },
  ): Promise<ServiceResult<GeneratedPlan>> {
    await wait(700);
    if (options?.simulateError) {
      return {
        mode: 'MOCK',
        simulatedOnly: true,
        data: null,
        error: {
          code: 'MOCK_PLANNER_UNAVAILABLE',
          message: 'Simulated planner outage: unable to generate a structured DAG right now.',
        },
      };
    }
    return {
      mode: 'MOCK',
      simulatedOnly: true,
      data: buildSimulatedPlan(prompt),
      error: null,
    };
  },

  async submitSensitiveAction(
    label: string,
    options?: { simulateError?: boolean },
  ): Promise<ServiceResult<{ acknowledgedAt: string; note: string }>> {
    await wait(600);
    if (options?.simulateError) {
      return {
        mode: 'MOCK',
        simulatedOnly: true,
        data: null,
        error: {
          code: 'MOCK_ACTION_FAILED',
          message: `Simulated error while submitting "${label}". No external state was mutated.`,
        },
      };
    }
    return {
      mode: 'MOCK',
      simulatedOnly: true,
      data: {
        acknowledgedAt: new Date().toISOString(),
        note: `Recorded "${label}" in local mock store only — no live payment, refund, or email was sent.`,
      },
      error: null,
    };
  },
};
