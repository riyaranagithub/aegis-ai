import { ReversibilityClass } from '@aegis/shared';
import { z } from 'zod';
import { NotFoundError } from '../../errors/app-error';
import type { ToolDefinition, ToolPublicInfo } from './tool.types';

const refOrString = z.string().min(1);
const refOrEmail = z
  .string()
  .refine(
    (v) =>
      /^\{\{step_[a-z0-9_]+\.[a-zA-Z0-9_]+\}\}$/.test(v) || /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v),
    'Must be a valid email address or a {{step_X.field}} template reference.',
  );

const INITIAL_TOOLS: ToolDefinition[] = [
  {
    name: 'order.lookup',
    version: '1.0.0',
    category: 'RECORD',
    description: 'Retrieve read-only order details and associated references.',
    reversibility: ReversibilityClass.COMPENSATABLE,
    baseRiskScore: 5,
    enabled: true,
    inputSchema: z.object({
      orderId: refOrString.optional(),
      invoiceId: refOrString.optional(),
      paymentId: refOrString.optional(),
    }),
    summarizeForHuman: (input) =>
      `Retrieve order details for ${String(input.orderId ?? input.invoiceId ?? input.paymentId ?? 'record')}.`,
  },
  {
    name: 'payment.verify',
    version: '1.0.0',
    category: 'RECORD',
    description: 'Verify payment settlement status before refunding or updating orders.',
    reversibility: ReversibilityClass.COMPENSATABLE,
    baseRiskScore: 8,
    enabled: true,
    inputSchema: z.object({
      paymentId: refOrString,
    }),
    summarizeForHuman: (input) => `Verify payment status for ${String(input.paymentId)}.`,
  },
  {
    name: 'refund.check_eligibility',
    version: '1.0.0',
    category: 'RECORD',
    description: 'Check refund eligibility against return window and prior refunds.',
    reversibility: ReversibilityClass.COMPENSATABLE,
    baseRiskScore: 10,
    enabled: true,
    inputSchema: z.object({
      orderId: refOrString,
      paymentId: refOrString,
      amount: z.number().positive(),
      currency: z.string().default('INR'),
    }),
    summarizeForHuman: (input) =>
      `Check refund eligibility of ${String(input.currency ?? 'INR')} ${String(input.amount)} for ${String(input.orderId)}.`,
  },
  {
    name: 'refund.prepare',
    version: '1.0.0',
    category: 'RECORD',
    description: 'Dry-run prepare refund payload without moving money.',
    reversibility: ReversibilityClass.COMPENSATABLE,
    baseRiskScore: 12,
    enabled: true,
    inputSchema: z.object({
      orderId: refOrString,
      paymentId: refOrString,
      amount: z.number().positive(),
      currency: z.string().default('INR'),
      reason: z.string().min(3).max(200),
    }),
    summarizeForHuman: (input) =>
      `Prepare refund payload for ${String(input.currency ?? 'INR')} ${String(input.amount)}.`,
  },
  {
    name: 'approval.request',
    version: '1.0.0',
    category: 'GOVERNANCE',
    description: 'Create a human-in-the-loop approval gate before sensitive actions run.',
    reversibility: ReversibilityClass.COMPENSATABLE,
    baseRiskScore: 10,
    enabled: true,
    inputSchema: z.object({
      targetStepKey: refOrString,
      action: refOrString,
      summary: z.string().min(3).max(300),
    }),
    summarizeForHuman: (input) => `Request human approval: ${String(input.summary)}.`,
  },
  {
    name: 'payment.refund',
    version: '1.0.0',
    category: 'PAYMENT',
    description: 'Execute customer refund after human approval.',
    reversibility: ReversibilityClass.SEMI_REVERSIBLE,
    baseRiskScore: 65,
    enabled: true,
    inputSchema: z.object({
      paymentId: refOrString,
      amountInr: z.number().positive(),
      currency: z.string().optional(),
      reason: z.string().min(3).max(200),
    }),
    summarizeForHuman: (input) =>
      `Execute refund of ${String(input.currency ?? 'INR')} ${String(input.amountInr)} on ${String(input.paymentId)}.`,
  },
  {
    name: 'payment.charge',
    version: '1.0.0',
    category: 'PAYMENT',
    description: 'Execute a payment charge or credit batch after human approval.',
    reversibility: ReversibilityClass.COMPENSATABLE,
    baseRiskScore: 70,
    compensationTool: 'payment.refund',
    enabled: true,
    inputSchema: z.object({
      amountInr: z.number().positive(),
      target: refOrString,
      reason: z.string().min(3).max(200).optional(),
    }),
    summarizeForHuman: (input) =>
      `Charge/credit ₹${String(input.amountInr)} for target ${String(input.target)}.`,
  },
  {
    name: 'order.update_status',
    version: '1.0.0',
    category: 'RECORD',
    description: 'Update order lifecycle status with verified external reference.',
    reversibility: ReversibilityClass.COMPENSATABLE,
    baseRiskScore: 30,
    enabled: true,
    inputSchema: z.object({
      orderId: refOrString,
      status: refOrString,
      refundRef: refOrString.optional(),
    }),
    summarizeForHuman: (input) =>
      `Update order ${String(input.orderId)} status to ${String(input.status)}.`,
  },
  {
    name: 'email.prepare',
    version: '1.0.0',
    category: 'RECORD',
    description: 'Draft customer confirmation email for review without sending.',
    reversibility: ReversibilityClass.COMPENSATABLE,
    baseRiskScore: 10,
    enabled: true,
    inputSchema: z.object({
      to: refOrEmail,
      template: refOrString,
      orderId: refOrString.optional(),
      refundRef: refOrString.optional(),
    }),
    summarizeForHuman: (input) => `Draft "${String(input.template)}" email.`,
  },
  {
    name: 'email.send',
    version: '1.0.0',
    category: 'COMMUNICATION',
    description: 'Send customer-facing transactional email after appropriate approval.',
    reversibility: ReversibilityClass.NON_REVERSIBLE,
    baseRiskScore: 40,
    enabled: true,
    inputSchema: z.object({
      to: refOrEmail,
      template: refOrString,
      orderId: refOrString.optional(),
    }),
    summarizeForHuman: (input) => `Send "${String(input.template)}" email to recipient.`,
  },
  {
    name: 'ticket.create',
    version: '1.0.0',
    category: 'RECORD',
    description: 'Create internal support or finance reconciliation ticket.',
    reversibility: ReversibilityClass.COMPENSATABLE,
    baseRiskScore: 15,
    enabled: true,
    inputSchema: z.object({
      queue: refOrString,
      priority: z.enum(['LOW', 'MEDIUM', 'HIGH']).default('MEDIUM'),
      title: z.string().min(3).max(160),
    }),
    summarizeForHuman: (input) =>
      `Create ${String(input.priority ?? 'MEDIUM')} ticket in ${String(input.queue)}.`,
  },
  {
    name: 'slack.notify',
    version: '1.0.0',
    category: 'NOTIFICATION',
    description: 'Post operational alert to a configured Slack channel.',
    reversibility: ReversibilityClass.NON_REVERSIBLE,
    baseRiskScore: 20,
    enabled: true,
    inputSchema: z.object({
      channel: z.string().startsWith('#'),
      message: z.string().min(1).max(500),
    }),
    summarizeForHuman: (input) => `Post notification to ${String(input.channel)}.`,
  },
  {
    name: 'workflow.record_result',
    version: '1.0.0',
    category: 'RECORD',
    description: 'Record final execution outcomes and audit references.',
    reversibility: ReversibilityClass.COMPENSATABLE,
    baseRiskScore: 5,
    enabled: true,
    inputSchema: z
      .object({
        orderId: refOrString.optional(),
        refundRef: refOrString.optional(),
        paymentRef: refOrString.optional(),
        emailRef: refOrString.optional(),
        ticketRef: refOrString.optional(),
      })
      .passthrough(),
    summarizeForHuman: () => 'Record execution results in workflow audit ledger.',
  },
];

export class ToolRegistry {
  private readonly tools = new Map<string, ToolDefinition>();

  constructor(seed: ToolDefinition[] = INITIAL_TOOLS) {
    for (const tool of seed) {
      this.tools.set(tool.name, tool);
    }
  }

  public listPublic(): ToolPublicInfo[] {
    return Array.from(this.tools.values()).map(
      ({ inputSchema: _s, summarizeForHuman: _h, ...pub }) => pub,
    );
  }

  public get(name: string): ToolDefinition | undefined {
    return this.tools.get(name);
  }

  public requireEnabled(name: string): ToolDefinition {
    const tool = this.tools.get(name);
    if (!tool) {
      throw new NotFoundError(`Tool "${name}" is not registered.`);
    }
    if (!tool.enabled) {
      throw new NotFoundError(`Tool "${name}" is currently disabled by policy.`);
    }
    return tool;
  }

  public setEnabled(name: string, enabled: boolean): ToolPublicInfo {
    const tool = this.tools.get(name);
    if (!tool) {
      throw new NotFoundError(`Tool "${name}" is not registered.`);
    }
    tool.enabled = enabled;
    const { inputSchema: _s, summarizeForHuman: _h, ...pub } = tool;
    return pub;
  }
}

export const toolRegistry = new ToolRegistry();
