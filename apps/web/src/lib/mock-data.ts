import {
  ApprovalStatus,
  LogLevel,
  LogSource,
  ProviderMode,
  ReversibilityClass,
  RiskLevel,
  StepStatus,
  WorkflowStatus,
} from '@aegis/shared';

export interface MockCheckpoint {
  seq: number;
  phase:
    'PRE_EXECUTION' | 'INTENT_RECORDED' | 'POST_EXECUTION' | 'RECONCILED' | 'POST_COMPENSATION';
  stateHash: string;
  externalRefId?: string;
  timestamp: string;
  snapshot: Record<string, unknown>;
}

export interface MockStep {
  id: string;
  stepKey: string;
  sequenceNo: number;
  dependsOnKeys: string[];
  toolName: string;
  description: string;
  status: StepStatus;
  reversibility: ReversibilityClass;
  riskLevel: RiskLevel;
  riskScore: number;
  requiresApproval: boolean;
  attemptCount: number;
  maxAttempts: number;
  idempotencyKey: string;
  inputPayload: Record<string, unknown>;
  outputPayload?: Record<string, unknown>;
  error?: {
    errorClass: 'TRANSIENT' | 'TIMEOUT_AMBIGUOUS' | 'BUSINESS_ERROR' | 'PERMANENT';
    code: string;
    message: string;
    reconciliationNote?: string;
  };
  compensation?: {
    toolName: string | null;
    strategy: 'AUTO_REVERSE' | 'CORRECTION_NOTICE' | 'MANUAL_TASK';
    status: 'PENDING' | 'COMPLETED' | 'SKIPPED_NON_REVERSIBLE';
    note: string;
  };
  checkpoints: MockCheckpoint[];
}

export interface MockLog {
  id: string;
  stepKey?: string;
  level: LogLevel;
  source: LogSource;
  message: string;
  timestamp: string;
}

export interface MockWorkflow {
  id: string;
  traceId: string;
  title: string;
  userPrompt: string;
  requestedBy: string;
  status: WorkflowStatus;
  riskLevel: RiskLevel;
  maxRiskScore: number;
  providerMode: ProviderMode;
  requiresManualReview: boolean;
  planHash: string;
  startedAt?: string;
  completedAt?: string;
  createdAt: string;
  updatedAt: string;
  steps: MockStep[];
  logs: MockLog[];
}

export interface MockApproval {
  id: string;
  workflowId: string;
  workflowTitle: string;
  stepId: string;
  stepKey: string;
  toolName: string;
  requestedBy: string;
  humanSummary: string;
  riskLevel: RiskLevel;
  riskScore: number;
  reversibility: ReversibilityClass;
  requiredApprovals: number;
  triggeredRules: Array<{ ruleId: string; reason: string }>;
  payloadPreview: Record<string, unknown>;
  status: ApprovalStatus;
  expiresAt: string;
  decidedBy?: string;
  decidedAt?: string;
  decisionNote?: string;
  createdAt: string;
}

export interface MockAuditEntry {
  id: string;
  workflowId: string;
  workflowTitle: string;
  actorType: 'USER' | 'AGENT' | 'SYSTEM';
  actor: string;
  action: string;
  resource: string;
  prevHash: string;
  eventHash: string;
  timestamp: string;
}

export interface ConnectedTool {
  id: string;
  name: string;
  provider: string;
  category: 'PAYMENT' | 'COMMUNICATION' | 'RECORD' | 'NOTIFICATION';
  reversibility: ReversibilityClass;
  baseRiskScore: number;
  mode: 'MOCK' | 'TEST_MODE';
  connected: boolean;
  enabled: boolean;
  description: string;
}

export const INITIAL_WORKFLOWS: MockWorkflow[] = [
  {
    id: 'wf-1042',
    traceId: 'trc_9f4a21c0e8',
    title: 'Refund ₹2,500 for Order #4821 & Notify Customer',
    userPrompt:
      'Look up order #4821, issue a ₹2,500 refund for damaged packaging, and send an apology email to the customer.',
    requestedBy: 'Ananya Sharma',
    status: WorkflowStatus.AWAITING_APPROVAL,
    riskLevel: RiskLevel.HIGH,
    maxRiskScore: 76,
    providerMode: ProviderMode.MOCK,
    requiresManualReview: false,
    planHash: 'sha256:4a9c8f1d2e7b...39ab',
    startedAt: '2026-12-21T12:12:00Z',
    createdAt: '2026-12-21T12:11:30Z',
    updatedAt: '2026-12-21T12:12:18Z',
    steps: [
      {
        id: 'stp-1042-1',
        stepKey: 'step_1',
        sequenceNo: 1,
        dependsOnKeys: [],
        toolName: 'order.lookup',
        description: 'Retrieve Order #4821 details, payment ref, and customer email.',
        status: StepStatus.COMPLETED,
        reversibility: ReversibilityClass.COMPENSATABLE,
        riskLevel: RiskLevel.LOW,
        riskScore: 8,
        requiresApproval: false,
        attemptCount: 1,
        maxAttempts: 3,
        idempotencyKey: 'idem_wf1042_s1_v1',
        inputPayload: { orderId: 'ORD-4821' },
        outputPayload: {
          orderId: 'ORD-4821',
          amountInr: 2500,
          paymentId: 'pay_mock_8812',
          customerEmail: 'r***@example.com',
          status: 'DELIVERED',
        },
        checkpoints: [
          {
            seq: 1,
            phase: 'PRE_EXECUTION',
            stateHash: 'sha256:0e12bc...8f11',
            timestamp: '2026-12-21T12:12:01Z',
            snapshot: { orderId: 'ORD-4821' },
          },
          {
            seq: 2,
            phase: 'POST_EXECUTION',
            stateHash: 'sha256:7d31aa...44c9',
            externalRefId: 'ord_lookup_4821',
            timestamp: '2026-12-21T12:12:02Z',
            snapshot: { found: true, amountInr: 2500 },
          },
        ],
      },
      {
        id: 'stp-1042-2',
        stepKey: 'step_2',
        sequenceNo: 2,
        dependsOnKeys: ['step_1'],
        toolName: 'payment.refund',
        description: 'Issue refund of ₹2,500 to original payment instrument (pay_mock_8812).',
        status: StepStatus.AWAITING_APPROVAL,
        reversibility: ReversibilityClass.SEMI_REVERSIBLE,
        riskLevel: RiskLevel.HIGH,
        riskScore: 76,
        requiresApproval: true,
        attemptCount: 0,
        maxAttempts: 3,
        idempotencyKey: 'idem_wf1042_s2_v1',
        inputPayload: {
          paymentId: 'pay_mock_8812',
          amountInr: 2500,
          reason: 'Damaged packaging claim',
        },
        compensation: {
          toolName: null,
          strategy: 'MANUAL_TASK',
          status: 'PENDING',
          note: 'Bank refunds cannot be instantaneously un-settled; requires manual ops follow-up.',
        },
        checkpoints: [
          {
            seq: 1,
            phase: 'PRE_EXECUTION',
            stateHash: 'sha256:9b55ef...021d',
            timestamp: '2026-12-21T12:12:03Z',
            snapshot: { gate: 'AWAITING_HUMAN_APPROVAL', riskScore: 76 },
          },
        ],
      },
      {
        id: 'stp-1042-3',
        stepKey: 'step_3',
        sequenceNo: 3,
        dependsOnKeys: ['step_2'],
        toolName: 'email.send',
        description: 'Send apology and refund confirmation email to customer.',
        status: StepStatus.BLOCKED_BY_DEPENDENCY,
        reversibility: ReversibilityClass.NON_REVERSIBLE,
        riskLevel: RiskLevel.MEDIUM,
        riskScore: 42,
        requiresApproval: false,
        attemptCount: 0,
        maxAttempts: 3,
        idempotencyKey: 'idem_wf1042_s3_v1',
        inputPayload: {
          to: 'r***@example.com',
          template: 'refund_apology_v2',
          orderId: 'ORD-4821',
        },
        compensation: {
          toolName: 'email.send_correction',
          strategy: 'CORRECTION_NOTICE',
          status: 'PENDING',
          note: 'Sent emails cannot be recalled; AEGIS creates an approval-gated correction task.',
        },
        checkpoints: [],
      },
    ],
    logs: [
      {
        id: 'lg-1',
        level: LogLevel.INFO,
        source: LogSource.PLANNER,
        message: 'Generated 3-step DAG plan from natural-language request (simulated).',
        timestamp: '2026-12-21T12:11:58Z',
      },
      {
        id: 'lg-2',
        stepKey: 'step_2',
        level: LogLevel.WARN,
        source: LogSource.GOVERNANCE,
        message:
          'Deterministic floor applied: payment.refund forced to HIGH (76/100) — approval required.',
        timestamp: '2026-12-21T12:11:59Z',
      },
      {
        id: 'lg-3',
        stepKey: 'step_1',
        level: LogLevel.INFO,
        source: LogSource.TOOL,
        message: 'order.lookup completed (PII fields redacted from log output).',
        timestamp: '2026-12-21T12:12:02Z',
      },
      {
        id: 'lg-4',
        stepKey: 'step_2',
        level: LogLevel.INFO,
        source: LogSource.WORKER,
        message: 'Workflow durably paused at AWAITING_APPROVAL (planHash verified).',
        timestamp: '2026-12-21T12:12:03Z',
      },
    ],
  },
  {
    id: 'wf-1041',
    traceId: 'trc_7b11de88a2',
    title: 'Bulk Credit ₹15,000 to 8 VIP Accounts',
    userPrompt:
      'Issue ₹15,000 promotional credit across the 8 VIP accounts impacted by Friday checkout outage and notify Slack #ops.',
    requestedBy: 'Rohan Mehta',
    status: WorkflowStatus.AWAITING_APPROVAL,
    riskLevel: RiskLevel.CRITICAL,
    maxRiskScore: 92,
    providerMode: ProviderMode.MOCK,
    requiresManualReview: false,
    planHash: 'sha256:9e2a41c7f1b8...17fd',
    startedAt: '2026-12-21T11:48:00Z',
    createdAt: '2026-12-21T11:47:10Z',
    updatedAt: '2026-12-21T11:48:12Z',
    steps: [
      {
        id: 'stp-1041-1',
        stepKey: 'step_1',
        sequenceNo: 1,
        dependsOnKeys: [],
        toolName: 'payment.charge',
        description: 'Credit ₹15,000 total batch across 8 VIP accounts (₹1,875 each).',
        status: StepStatus.AWAITING_APPROVAL,
        reversibility: ReversibilityClass.COMPENSATABLE,
        riskLevel: RiskLevel.CRITICAL,
        riskScore: 92,
        requiresApproval: true,
        attemptCount: 0,
        maxAttempts: 2,
        idempotencyKey: 'idem_wf1041_s1_v1',
        inputPayload: { batchSize: 8, totalAmountInr: 15000, reason: 'Outage SLA credit' },
        checkpoints: [],
      },
      {
        id: 'stp-1041-2',
        stepKey: 'step_2',
        sequenceNo: 2,
        dependsOnKeys: ['step_1'],
        toolName: 'slack.notify',
        description: 'Post settlement summary to #ops-alerts channel.',
        status: StepStatus.BLOCKED_BY_DEPENDENCY,
        reversibility: ReversibilityClass.NON_REVERSIBLE,
        riskLevel: RiskLevel.LOW,
        riskScore: 18,
        requiresApproval: false,
        attemptCount: 0,
        maxAttempts: 3,
        idempotencyKey: 'idem_wf1041_s2_v1',
        inputPayload: { channel: '#ops-alerts', message: 'VIP outage credits issued.' },
        checkpoints: [],
      },
    ],
    logs: [
      {
        id: 'lg-1041-1',
        stepKey: 'step_1',
        level: LogLevel.WARN,
        source: LogSource.GOVERNANCE,
        message:
          'Rule BULK_AMOUNT_CRITICAL triggered (> ₹10,000 & > 5 recipients). Dual approval required.',
        timestamp: '2026-12-21T11:48:04Z',
      },
    ],
  },
  {
    id: 'wf-1040',
    traceId: 'trc_44c9aa1209',
    title: 'Retry Failed Invoice Sync & Alert Finance',
    userPrompt:
      'Re-run invoice lookup for #INV-7712, create reconciliation ticket, and ping Slack.',
    requestedBy: 'Priya Nair',
    status: WorkflowStatus.EXECUTING,
    riskLevel: RiskLevel.LOW,
    maxRiskScore: 22,
    providerMode: ProviderMode.MOCK,
    requiresManualReview: false,
    planHash: 'sha256:2f88ca10b3e2...89c1',
    startedAt: '2026-12-21T12:20:00Z',
    createdAt: '2026-12-21T12:19:45Z',
    updatedAt: '2026-12-21T12:21:05Z',
    steps: [
      {
        id: 'stp-1040-1',
        stepKey: 'step_1',
        sequenceNo: 1,
        dependsOnKeys: [],
        toolName: 'order.lookup',
        description: 'Verify invoice #INV-7712 settlement state.',
        status: StepStatus.COMPLETED,
        reversibility: ReversibilityClass.COMPENSATABLE,
        riskLevel: RiskLevel.LOW,
        riskScore: 6,
        requiresApproval: false,
        attemptCount: 1,
        maxAttempts: 3,
        idempotencyKey: 'idem_wf1040_s1_v1',
        inputPayload: { invoiceId: 'INV-7712' },
        outputPayload: { status: 'MISMATCH_DETECTED', deltaInr: 420 },
        checkpoints: [
          {
            seq: 1,
            phase: 'POST_EXECUTION',
            stateHash: 'sha256:55cc19...7e0a',
            timestamp: '2026-12-21T12:20:10Z',
            snapshot: { deltaInr: 420 },
          },
        ],
      },
      {
        id: 'stp-1040-2',
        stepKey: 'step_2',
        sequenceNo: 2,
        dependsOnKeys: ['step_1'],
        toolName: 'ticket.create',
        description: 'Open finance reconciliation ticket.',
        status: StepStatus.RUNNING,
        reversibility: ReversibilityClass.COMPENSATABLE,
        riskLevel: RiskLevel.LOW,
        riskScore: 15,
        requiresApproval: false,
        attemptCount: 1,
        maxAttempts: 3,
        idempotencyKey: 'idem_wf1040_s2_v1',
        inputPayload: { queue: 'FINANCE_OPS', priority: 'MEDIUM', ref: 'INV-7712' },
        checkpoints: [
          {
            seq: 1,
            phase: 'INTENT_RECORDED',
            stateHash: 'sha256:88ad32...11b0',
            timestamp: '2026-12-21T12:20:42Z',
            snapshot: { idempotencyKey: 'idem_wf1040_s2_v1' },
          },
        ],
      },
    ],
    logs: [
      {
        id: 'lg-1040-1',
        stepKey: 'step_2',
        level: LogLevel.INFO,
        source: LogSource.WORKER,
        message: 'AUTO_ALLOW policy matched. Executing ticket.create with intent checkpoint.',
        timestamp: '2026-12-21T12:20:42Z',
      },
    ],
  },
  {
    id: 'wf-1039',
    traceId: 'trc_60e2fb4491',
    title: 'Process Subscription Renewal & Send Receipt',
    userPrompt: 'Charge annual renewal ₹4,999 for workspace ACME-04 and send receipt email.',
    requestedBy: 'Ananya Sharma',
    status: WorkflowStatus.FAILED,
    riskLevel: RiskLevel.HIGH,
    maxRiskScore: 74,
    providerMode: ProviderMode.MOCK,
    requiresManualReview: true,
    planHash: 'sha256:1b42da90f7c4...66aa',
    startedAt: '2026-12-21T10:14:00Z',
    completedAt: '2026-12-21T10:16:28Z',
    createdAt: '2026-12-21T10:12:00Z',
    updatedAt: '2026-12-21T10:16:28Z',
    steps: [
      {
        id: 'stp-1039-1',
        stepKey: 'step_1',
        sequenceNo: 1,
        dependsOnKeys: [],
        toolName: 'payment.charge',
        description: 'Charge ₹4,999 renewal on workspace ACME-04.',
        status: StepStatus.COMPLETED,
        reversibility: ReversibilityClass.COMPENSATABLE,
        riskLevel: RiskLevel.HIGH,
        riskScore: 74,
        requiresApproval: true,
        attemptCount: 2,
        maxAttempts: 3,
        idempotencyKey: 'idem_wf1039_s1_v1',
        inputPayload: { workspaceId: 'ACME-04', amountInr: 4999 },
        outputPayload: { chargeId: 'chg_mock_9102', status: 'CAPTURED' },
        checkpoints: [
          {
            seq: 1,
            phase: 'INTENT_RECORDED',
            stateHash: 'sha256:ab12de...90f1',
            timestamp: '2026-12-21T10:14:12Z',
            snapshot: { idempotencyKey: 'idem_wf1039_s1_v1' },
          },
          {
            seq: 2,
            phase: 'RECONCILED',
            stateHash: 'sha256:cc41ef...18b2',
            externalRefId: 'chg_mock_9102',
            timestamp: '2026-12-21T10:14:29Z',
            snapshot: { verifiedViaStatusCheck: true, duplicatePrevented: true },
          },
        ],
      },
      {
        id: 'stp-1039-2',
        stepKey: 'step_2',
        sequenceNo: 2,
        dependsOnKeys: ['step_1'],
        toolName: 'email.send',
        description: 'Deliver VAT receipt email to billing@acme-example.com.',
        status: StepStatus.FAILED,
        reversibility: ReversibilityClass.NON_REVERSIBLE,
        riskLevel: RiskLevel.MEDIUM,
        riskScore: 38,
        requiresApproval: false,
        attemptCount: 3,
        maxAttempts: 3,
        idempotencyKey: 'idem_wf1039_s2_v1',
        inputPayload: { to: 'b***@acme-example.com', template: 'vat_receipt_v1' },
        error: {
          errorClass: 'BUSINESS_ERROR',
          code: 'SMTP_RECIPIENT_BOUNCED',
          message: 'Mock Email API returned 422: Mailbox unavailable (chaos scenario simulated).',
          reconciliationNote: 'Step 1 (payment.charge) is eligible for automatic saga refund.',
        },
        checkpoints: [
          {
            seq: 1,
            phase: 'INTENT_RECORDED',
            stateHash: 'sha256:31fe90...2c44',
            timestamp: '2026-12-21T10:15:10Z',
            snapshot: { attempt: 3 },
          },
        ],
      },
    ],
    logs: [
      {
        id: 'lg-1039-1',
        stepKey: 'step_1',
        level: LogLevel.WARN,
        source: LogSource.RECONCILER,
        message:
          'Timeout detected after payment call; verifyStatus confirmed charge chg_mock_9102 (no double charge).',
        timestamp: '2026-12-21T10:14:29Z',
      },
      {
        id: 'lg-1039-2',
        stepKey: 'step_2',
        level: LogLevel.ERROR,
        source: LogSource.TOOL,
        message: 'email.send permanently failed after 3 attempts (SMTP_RECIPIENT_BOUNCED).',
        timestamp: '2026-12-21T10:16:28Z',
      },
    ],
  },
  {
    id: 'wf-1038',
    traceId: 'trc_12fe0991c4',
    title: 'Generate Payment Link & Create Support Ticket',
    userPrompt: 'Create a ₹1,200 Razorpay link for Order #4789 and log a follow-up ticket.',
    requestedBy: 'Vikram Desai',
    status: WorkflowStatus.COMPLETED,
    riskLevel: RiskLevel.MEDIUM,
    maxRiskScore: 44,
    providerMode: ProviderMode.MOCK,
    requiresManualReview: false,
    planHash: 'sha256:8c30aa71d1e8...04ef',
    startedAt: '2026-12-21T09:02:00Z',
    completedAt: '2026-12-21T09:02:41Z',
    createdAt: '2026-12-21T09:01:20Z',
    updatedAt: '2026-12-21T09:02:41Z',
    steps: [
      {
        id: 'stp-1038-1',
        stepKey: 'step_1',
        sequenceNo: 1,
        dependsOnKeys: [],
        toolName: 'payment.create_link',
        description: 'Generate ₹1,200 payment link for Order #4789.',
        status: StepStatus.COMPLETED,
        reversibility: ReversibilityClass.COMPENSATABLE,
        riskLevel: RiskLevel.MEDIUM,
        riskScore: 44,
        requiresApproval: true,
        attemptCount: 1,
        maxAttempts: 3,
        idempotencyKey: 'idem_wf1038_s1_v1',
        inputPayload: { orderId: 'ORD-4789', amountInr: 1200 },
        outputPayload: { linkUrl: 'https://mock.pay/lnk_4789', expiresInHours: 24 },
        checkpoints: [
          {
            seq: 1,
            phase: 'POST_EXECUTION',
            stateHash: 'sha256:9f20ba...661c',
            externalRefId: 'lnk_4789',
            timestamp: '2026-12-21T09:02:20Z',
            snapshot: { status: 'ACTIVE' },
          },
        ],
      },
      {
        id: 'stp-1038-2',
        stepKey: 'step_2',
        sequenceNo: 2,
        dependsOnKeys: ['step_1'],
        toolName: 'ticket.create',
        description: 'Create follow-up support ticket referencing payment link.',
        status: StepStatus.COMPLETED,
        reversibility: ReversibilityClass.COMPENSATABLE,
        riskLevel: RiskLevel.LOW,
        riskScore: 12,
        requiresApproval: false,
        attemptCount: 1,
        maxAttempts: 3,
        idempotencyKey: 'idem_wf1038_s2_v1',
        inputPayload: { title: 'Follow up ORD-4789 link', linkId: 'lnk_4789' },
        outputPayload: { ticketId: 'TKT-9012' },
        checkpoints: [
          {
            seq: 1,
            phase: 'POST_EXECUTION',
            stateHash: 'sha256:41ac10...88d3',
            externalRefId: 'TKT-9012',
            timestamp: '2026-12-21T09:02:41Z',
            snapshot: { ticketId: 'TKT-9012' },
          },
        ],
      },
    ],
    logs: [
      {
        id: 'lg-1038-1',
        level: LogLevel.INFO,
        source: LogSource.WORKER,
        message: 'Workflow completed successfully with 2 verified checkpoints.',
        timestamp: '2026-12-21T09:02:41Z',
      },
    ],
  },
  {
    id: 'wf-1037',
    traceId: 'trc_01bc771a55',
    title: 'Partial Charge & Auto-Rollback Demo Run',
    userPrompt:
      'Charge deposit ₹3,000 for booking #B-209 and send confirmation email (fail step 2).',
    requestedBy: 'Kavya Iyer',
    status: WorkflowStatus.ROLLED_BACK,
    riskLevel: RiskLevel.HIGH,
    maxRiskScore: 71,
    providerMode: ProviderMode.MOCK,
    requiresManualReview: false,
    planHash: 'sha256:5e11cd09a8b7...44f0',
    startedAt: '2026-12-20T18:30:00Z',
    completedAt: '2026-12-20T18:31:15Z',
    createdAt: '2026-12-20T18:29:10Z',
    updatedAt: '2026-12-20T18:31:15Z',
    steps: [
      {
        id: 'stp-1037-1',
        stepKey: 'step_1',
        sequenceNo: 1,
        dependsOnKeys: [],
        toolName: 'payment.charge',
        description: 'Charge ₹3,000 deposit for booking #B-209.',
        status: StepStatus.COMPENSATED,
        reversibility: ReversibilityClass.COMPENSATABLE,
        riskLevel: RiskLevel.HIGH,
        riskScore: 71,
        requiresApproval: true,
        attemptCount: 1,
        maxAttempts: 3,
        idempotencyKey: 'idem_wf1037_s1_v1',
        inputPayload: { bookingId: 'B-209', amountInr: 3000 },
        outputPayload: { chargeId: 'chg_mock_7740' },
        compensation: {
          toolName: 'payment.refund',
          strategy: 'AUTO_REVERSE',
          status: 'COMPLETED',
          note: 'Automatic reverse refund ref_mock_7740 completed after step_2 failure.',
        },
        checkpoints: [
          {
            seq: 1,
            phase: 'POST_EXECUTION',
            stateHash: 'sha256:1a99cc...5b2e',
            externalRefId: 'chg_mock_7740',
            timestamp: '2026-12-20T18:30:18Z',
            snapshot: { chargeId: 'chg_mock_7740' },
          },
          {
            seq: 2,
            phase: 'POST_COMPENSATION',
            stateHash: 'sha256:7f44ab...12c0',
            externalRefId: 'ref_mock_7740',
            timestamp: '2026-12-20T18:31:15Z',
            snapshot: { refunded: true, amountInr: 3000 },
          },
        ],
      },
      {
        id: 'stp-1037-2',
        stepKey: 'step_2',
        sequenceNo: 2,
        dependsOnKeys: ['step_1'],
        toolName: 'email.send',
        description: 'Send booking confirmation email.',
        status: StepStatus.FAILED,
        reversibility: ReversibilityClass.NON_REVERSIBLE,
        riskLevel: RiskLevel.MEDIUM,
        riskScore: 35,
        requiresApproval: false,
        attemptCount: 3,
        maxAttempts: 3,
        idempotencyKey: 'idem_wf1037_s2_v1',
        inputPayload: { to: 'g***@example.com', template: 'booking_confirm' },
        error: {
          errorClass: 'PERMANENT',
          code: 'CHAOS_INJECTED_500',
          message: 'Simulated failure triggered to verify automatic saga rollback.',
        },
        checkpoints: [],
      },
    ],
    logs: [
      {
        id: 'lg-1037-1',
        stepKey: 'step_1',
        level: LogLevel.INFO,
        source: LogSource.WORKER,
        message: 'Saga compensation succeeded: payment.refund reversed chg_mock_7740.',
        timestamp: '2026-12-20T18:31:15Z',
      },
    ],
  },
];

export const INITIAL_APPROVALS: MockApproval[] = [
  {
    id: 'apr-201',
    workflowId: 'wf-1042',
    workflowTitle: 'Refund ₹2,500 for Order #4821 & Notify Customer',
    stepId: 'stp-1042-2',
    stepKey: 'step_2',
    toolName: 'payment.refund',
    requestedBy: 'Ananya Sharma',
    humanSummary: 'Issue a ₹2,500 refund to pay_mock_8812 for damaged packaging on Order #4821.',
    riskLevel: RiskLevel.HIGH,
    riskScore: 76,
    reversibility: ReversibilityClass.SEMI_REVERSIBLE,
    requiredApprovals: 1,
    triggeredRules: [
      { ruleId: 'FIN_REFUND_GATE', reason: 'All refunds >= ₹1 require human approval.' },
      { ruleId: 'SEMI_REV_NOTICE', reason: 'Refund settlement cannot be undone instantaneously.' },
    ],
    payloadPreview: {
      paymentId: 'pay_mock_8812',
      amountInr: 2500,
      reason: 'Damaged packaging claim',
    },
    status: ApprovalStatus.PENDING,
    expiresAt: '2026-12-21T16:12:00Z',
    createdAt: '2026-12-21T12:12:03Z',
  },
  {
    id: 'apr-202',
    workflowId: 'wf-1041',
    workflowTitle: 'Bulk Credit ₹15,000 to 8 VIP Accounts',
    stepId: 'stp-1041-1',
    stepKey: 'step_1',
    toolName: 'payment.charge',
    requestedBy: 'Rohan Mehta',
    humanSummary:
      'Execute a ₹15,000 batch credit across 8 VIP accounts (₹1,875 each) for Friday outage SLA.',
    riskLevel: RiskLevel.CRITICAL,
    riskScore: 92,
    reversibility: ReversibilityClass.COMPENSATABLE,
    requiredApprovals: 2,
    triggeredRules: [
      { ruleId: 'AMOUNT_THRESHOLD_CRITICAL', reason: 'Cumulative value exceeds ₹10,000 cap.' },
      { ruleId: 'BULK_RECIPIENT_LIMIT', reason: 'Affects more than 5 accounts simultaneously.' },
    ],
    payloadPreview: { batchSize: 8, totalAmountInr: 15000, reason: 'Outage SLA credit' },
    status: ApprovalStatus.PENDING,
    expiresAt: '2026-12-21T14:48:00Z',
    createdAt: '2026-12-21T11:48:04Z',
  },
  {
    id: 'apr-198',
    workflowId: 'wf-1038',
    workflowTitle: 'Generate Payment Link & Create Support Ticket',
    stepId: 'stp-1038-1',
    stepKey: 'step_1',
    toolName: 'payment.create_link',
    requestedBy: 'Vikram Desai',
    humanSummary: 'Create a 24h ₹1,200 payment link for Order #4789.',
    riskLevel: RiskLevel.MEDIUM,
    riskScore: 44,
    reversibility: ReversibilityClass.COMPENSATABLE,
    requiredApprovals: 1,
    triggeredRules: [
      { ruleId: 'PAYMENT_LINK_CREATE', reason: 'Outbound payment link generation.' },
    ],
    payloadPreview: { orderId: 'ORD-4789', amountInr: 1200 },
    status: ApprovalStatus.APPROVED,
    decidedBy: 'Siddharth Rao (Admin)',
    decidedAt: '2026-12-21T09:02:11Z',
    decisionNote: 'Verified customer chat transcript for ORD-4789.',
    expiresAt: '2026-12-21T13:01:20Z',
    createdAt: '2026-12-21T09:01:25Z',
  },
  {
    id: 'apr-195',
    workflowId: 'wf-1035',
    workflowTitle: 'Send Bulk Discount Email (1,200 Users)',
    stepId: 'stp-1035-1',
    stepKey: 'step_1',
    toolName: 'email.send',
    requestedBy: 'Rohan Mehta',
    humanSummary: 'Broadcast 40% promo email to 1,200 inactive accounts.',
    riskLevel: RiskLevel.CRITICAL,
    riskScore: 88,
    reversibility: ReversibilityClass.NON_REVERSIBLE,
    requiredApprovals: 2,
    triggeredRules: [
      { ruleId: 'NON_REVERSIBLE_BULK', reason: 'Bulk email cannot be recalled once dispatched.' },
    ],
    payloadPreview: { recipients: 1200, template: 'winback_40_off' },
    status: ApprovalStatus.REJECTED,
    decidedBy: 'Siddharth Rao (Admin)',
    decidedAt: '2026-12-20T16:45:00Z',
    decisionNote: 'Discount percentage needs Finance sign-off first.',
    expiresAt: '2026-12-20T20:00:00Z',
    createdAt: '2026-12-20T16:12:00Z',
  },
];

export const INITIAL_AUDIT: MockAuditEntry[] = [
  {
    id: 'aud-508',
    workflowId: 'wf-1042',
    workflowTitle: 'Refund ₹2,500 for Order #4821 & Notify Customer',
    actorType: 'SYSTEM',
    actor: 'governance-engine',
    action: 'approval.requested',
    resource: 'approval:apr-201',
    prevHash: 'e9f2c1...82aa',
    eventHash: '4a9c8f...39ab',
    timestamp: '2026-12-21T12:12:03Z',
  },
  {
    id: 'aud-507',
    workflowId: 'wf-1042',
    workflowTitle: 'Refund ₹2,500 for Order #4821 & Notify Customer',
    actorType: 'AGENT',
    actor: 'gemini-planner (sim)',
    action: 'plan.generated',
    resource: 'workflow:wf-1042',
    prevHash: '7c10bb...119f',
    eventHash: 'e9f2c1...82aa',
    timestamp: '2026-12-21T12:11:58Z',
  },
  {
    id: 'aud-506',
    workflowId: 'wf-1041',
    workflowTitle: 'Bulk Credit ₹15,000 to 8 VIP Accounts',
    actorType: 'SYSTEM',
    actor: 'governance-engine',
    action: 'policy.dual_approval_enforced',
    resource: 'step:stp-1041-1',
    prevHash: '3b44de...07c2',
    eventHash: '7c10bb...119f',
    timestamp: '2026-12-21T11:48:04Z',
  },
  {
    id: 'aud-505',
    workflowId: 'wf-1039',
    workflowTitle: 'Process Subscription Renewal & Send Receipt',
    actorType: 'SYSTEM',
    actor: 'reconciler',
    action: 'step.reconciled_no_duplicate',
    resource: 'step:stp-1039-1',
    prevHash: '10fa82...55d1',
    eventHash: '3b44de...07c2',
    timestamp: '2026-12-21T10:14:29Z',
  },
  {
    id: 'aud-504',
    workflowId: 'wf-1038',
    workflowTitle: 'Generate Payment Link & Create Support Ticket',
    actorType: 'USER',
    actor: 'Siddharth Rao',
    action: 'approval.approved',
    resource: 'approval:apr-198',
    prevHash: '88da09...41e3',
    eventHash: '10fa82...55d1',
    timestamp: '2026-12-21T09:02:11Z',
  },
  {
    id: 'aud-503',
    workflowId: 'wf-1037',
    workflowTitle: 'Partial Charge & Auto-Rollback Demo Run',
    actorType: 'SYSTEM',
    actor: 'saga-engine',
    action: 'step.compensated',
    resource: 'step:stp-1037-1',
    prevHash: '000000...genesis',
    eventHash: '88da09...41e3',
    timestamp: '2026-12-20T18:31:15Z',
  },
];

export const INITIAL_TOOLS: ConnectedTool[] = [
  {
    id: 'tool-mock-pay',
    name: 'Mock Payment API',
    provider: 'AEGIS Simulator',
    category: 'PAYMENT',
    reversibility: ReversibilityClass.COMPENSATABLE,
    baseRiskScore: 70,
    mode: 'MOCK',
    connected: true,
    enabled: true,
    description: 'Simulates charges, refunds, payment links, and optional chaos failures.',
  },
  {
    id: 'tool-mock-email',
    name: 'Mock Email API',
    provider: 'AEGIS Simulator',
    category: 'COMMUNICATION',
    reversibility: ReversibilityClass.NON_REVERSIBLE,
    baseRiskScore: 35,
    mode: 'MOCK',
    connected: true,
    enabled: true,
    description: 'Captures outbound email payloads safely with bounce/timeout simulation.',
  },
  {
    id: 'tool-razorpay',
    name: 'Razorpay Test Mode',
    provider: 'Razorpay',
    category: 'PAYMENT',
    reversibility: ReversibilityClass.SEMI_REVERSIBLE,
    baseRiskScore: 75,
    mode: 'TEST_MODE',
    connected: false,
    enabled: false,
    description: 'Planned Phase 6 adapter for test-mode links, refunds, and HMAC webhooks.',
  },
  {
    id: 'tool-resend',
    name: 'Resend Email API',
    provider: 'Resend',
    category: 'COMMUNICATION',
    reversibility: ReversibilityClass.NON_REVERSIBLE,
    baseRiskScore: 35,
    mode: 'TEST_MODE',
    connected: false,
    enabled: false,
    description: 'Planned Phase 6 adapter with idempotency header and delivery webhooks.',
  },
  {
    id: 'tool-orders',
    name: 'Order Lookup Tool',
    provider: 'Internal Mock DB',
    category: 'RECORD',
    reversibility: ReversibilityClass.COMPENSATABLE,
    baseRiskScore: 5,
    mode: 'MOCK',
    connected: true,
    enabled: true,
    description: 'Read-only order and invoice inspection with automatic PII masking.',
  },
  {
    id: 'tool-slack',
    name: 'Slack Alerts Webhook',
    provider: 'Slack',
    category: 'NOTIFICATION',
    reversibility: ReversibilityClass.NON_REVERSIBLE,
    baseRiskScore: 20,
    mode: 'MOCK',
    connected: true,
    enabled: true,
    description: 'Dispatches operational notifications and manual review alerts.',
  },
];

export const ANALYTICS_TREND = [
  { day: 'Mon', completed: 14, recovered: 2, failed: 1 },
  { day: 'Tue', completed: 19, recovered: 3, failed: 0 },
  { day: 'Wed', completed: 16, recovered: 1, failed: 2 },
  { day: 'Thu', completed: 24, recovered: 4, failed: 1 },
  { day: 'Fri', completed: 28, recovered: 3, failed: 1 },
  { day: 'Sat', completed: 12, recovered: 1, failed: 0 },
  { day: 'Sun', completed: 18, recovered: 2, failed: 1 },
];
