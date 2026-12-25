import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { defaultMockToolStore, ToolDomainError, type MockToolDataStore } from './mock-store';
import type { SafeToolDefinition, ToolRiskAssessment } from './types';

const ALL_ROLES = ['ADMIN', 'APPROVER', 'OPERATOR', 'AUDITOR'] as const;
const WRITE_ROLES = ['ADMIN', 'APPROVER', 'OPERATOR'] as const;
const SENSITIVE_ROLES = ['ADMIN', 'APPROVER', 'OPERATOR'] as const;

const maskEmail = (email: string) => email.replace(/^(.)[^@]*(@.*)$/, '$1***$2');
const maskPhone = (phone: string) => phone.replace(/(\d{2})\d+(\d{2})$/, '$1*****$2');

const lowRisk = (score: number, reason: string): ToolRiskAssessment => ({
  riskLevel: 'LOW',
  riskScore: score,
  requiresApproval: false,
  reasons: [reason],
});

export function createPredefinedTools(
  store: MockToolDataStore = defaultMockToolStore,
): SafeToolDefinition<unknown, Record<string, unknown>>[] {
  // 1. getOrderDetails
  const getOrderDetails = {
    name: 'getOrderDetails',
    version: '1.0.0',
    category: 'ORDER' as const,
    description: 'Read-only lookup of order details, line items, and linked payment reference.',
    reversibility: 'COMPENSATABLE' as const,
    baseRiskScore: 5,
    requiresApprovalByDefault: false,
    allowedRoles: [...ALL_ROLES],
    inputSchema: z.object({ orderId: z.string().trim().min(2).max(40) }).strict(),
    evaluateRisk: () => lowRisk(5, 'Read-only order query.'),
    execute: (input: { orderId: string }) => {
      const normalized = store.normalizeOrderId(input.orderId);
      const order = store.orders.get(normalized);
      if (!order) {
        throw new ToolDomainError('NOT_FOUND', `Order "${normalized}" was not found.`);
      }
      return { ...order, simulated: true };
    },
  };

  // 2. checkPaymentStatus
  const checkPaymentStatus = {
    name: 'checkPaymentStatus',
    version: '1.0.0',
    category: 'PAYMENT' as const,
    description: 'Read-only check of payment settlement status and refunded balance.',
    reversibility: 'COMPENSATABLE' as const,
    baseRiskScore: 8,
    requiresApprovalByDefault: false,
    allowedRoles: [...ALL_ROLES],
    inputSchema: z
      .object({
        paymentId: z.string().trim().min(2).max(80).optional(),
        orderId: z.string().trim().min(2).max(40).optional(),
      })
      .strict()
      .refine((v) => Boolean(v.paymentId || v.orderId), {
        message: 'Provide either paymentId or orderId.',
      }),
    evaluateRisk: () => lowRisk(8, 'Read-only payment status verification.'),
    execute: (input: { paymentId?: string; orderId?: string }) => {
      let payment = input.paymentId ? store.payments.get(input.paymentId) : undefined;
      if (!payment && input.orderId) {
        const order = store.orders.get(store.normalizeOrderId(input.orderId));
        if (order) payment = store.payments.get(order.paymentId);
      }
      if (!payment) {
        throw new ToolDomainError('NOT_FOUND', 'Payment record was not found.');
      }
      return { ...payment, simulated: true };
    },
  };

  // 3. checkRefundEligibility
  const checkRefundEligibility = {
    name: 'checkRefundEligibility',
    version: '1.0.0',
    category: 'REFUND' as const,
    description: 'Evaluates order status, refund window, and remaining refundable balance.',
    reversibility: 'COMPENSATABLE' as const,
    baseRiskScore: 10,
    requiresApprovalByDefault: false,
    allowedRoles: [...ALL_ROLES],
    inputSchema: z
      .object({
        orderId: z.string().trim().min(2).max(40),
        amount: z.number().positive().max(1_000_000),
      })
      .strict(),
    evaluateRisk: () => lowRisk(10, 'Read-only eligibility policy check.'),
    execute: (input: { orderId: string; amount: number }) => {
      const normalized = store.normalizeOrderId(input.orderId);
      const order = store.orders.get(normalized);
      if (!order) {
        throw new ToolDomainError('NOT_FOUND', `Order "${normalized}" was not found.`);
      }
      const payment = store.payments.get(order.paymentId);
      const reasons: string[] = [];

      if (!payment || (payment.status !== 'PAID' && payment.status !== 'PARTIALLY_REFUNDED')) {
        reasons.push('Original payment is not in a refundable paid state.');
      }
      if (input.amount > order.refundableAmount) {
        reasons.push(
          `Requested ₹${input.amount} exceeds refundable balance ₹${order.refundableAmount}.`,
        );
      }
      const ageDays = Math.floor(
        (Date.now() - new Date(order.purchasedAt).getTime()) / (1000 * 60 * 60 * 24),
      );
      if (ageDays > order.refundWindowDays) {
        reasons.push(
          `Order age (${ageDays}d) exceeds ${order.refundWindowDays}-day refund window.`,
        );
      }

      return {
        orderId: order.orderId,
        paymentId: order.paymentId,
        eligible: reasons.length === 0,
        requestedAmount: input.amount,
        maxRefundableAmount: order.refundableAmount,
        reasons,
        simulated: true,
      };
    },
  };

  // 4. prepareRefund
  const prepareRefund = {
    name: 'prepareRefund',
    version: '1.0.0',
    category: 'REFUND' as const,
    description: 'Creates a dry-run refund proposal without moving money.',
    reversibility: 'COMPENSATABLE' as const,
    baseRiskScore: 15,
    requiresApprovalByDefault: false,
    allowedRoles: [...WRITE_ROLES],
    inputSchema: z
      .object({
        orderId: z.string().trim().min(2).max(40),
        amount: z.number().positive().max(1_000_000),
        reason: z.string().trim().min(3).max(240),
      })
      .strict(),
    evaluateRisk: () => lowRisk(15, 'Dry-run refund preparation; no funds moved.'),
    execute: (input: { orderId: string; amount: number; reason: string }) => {
      const normalized = store.normalizeOrderId(input.orderId);
      const order = store.orders.get(normalized);
      if (!order) {
        throw new ToolDomainError('NOT_FOUND', `Order "${normalized}" was not found.`);
      }
      if (input.amount > order.refundableAmount) {
        throw new ToolDomainError(
          'BUSINESS_ERROR',
          `Cannot prepare refund of ₹${input.amount}; max refundable is ₹${order.refundableAmount}.`,
        );
      }
      const draftId = `rfd_draft_${randomUUID().replace(/-/g, '').slice(0, 10)}`;
      const draft = {
        draftId,
        orderId: order.orderId,
        paymentId: order.paymentId,
        amount: input.amount,
        currency: order.currency,
        reason: input.reason,
        status: 'PREPARED_AWAITING_APPROVAL',
        moneyMoved: false,
        simulated: true,
      };
      store.preparedRefunds.set(draftId, draft);
      return draft;
    },
  };

  // 5. executeRefund (SENSITIVE — MUST HAVE VALID APPROVAL)
  const executeRefund = {
    name: 'executeRefund',
    version: '1.0.0',
    category: 'REFUND' as const,
    description: 'Executes a mock refund after backend approval verification.',
    reversibility: 'SEMI_REVERSIBLE' as const,
    baseRiskScore: 72,
    requiresApprovalByDefault: true,
    allowedRoles: [...SENSITIVE_ROLES],
    inputSchema: z
      .object({
        orderId: z.string().trim().min(2).max(40),
        paymentId: z.string().trim().min(2).max(80),
        amount: z.number().positive().max(1_000_000),
        reason: z.string().trim().min(3).max(240),
      })
      .strict(),
    evaluateRisk: (input: { amount: number }): ToolRiskAssessment => {
      if (input.amount > 10_000) {
        return {
          riskLevel: 'CRITICAL',
          riskScore: 92,
          requiresApproval: true,
          reasons: [`Refund ₹${input.amount} exceeds ₹10,000 critical threshold.`],
        };
      }
      return {
        riskLevel: 'HIGH',
        riskScore: 76,
        requiresApproval: true,
        reasons: [`Financial refund of ₹${input.amount} requires verified human approval.`],
      };
    },
    execute: (
      input: { orderId: string; paymentId: string; amount: number; reason: string },
      ctx: { idempotencyKey?: string },
    ) => {
      const normalized = store.normalizeOrderId(input.orderId);
      const order = store.orders.get(normalized);
      const payment = store.payments.get(input.paymentId);
      if (!order || !payment || payment.orderId !== order.orderId) {
        throw new ToolDomainError('NOT_FOUND', 'Matching order and payment record not found.');
      }
      if (input.amount > order.refundableAmount) {
        throw new ToolDomainError(
          'BUSINESS_ERROR',
          `Refund ₹${input.amount} exceeds remaining refundable balance ₹${order.refundableAmount}.`,
        );
      }

      const refundId = `ref_mock_${randomUUID().replace(/-/g, '').slice(0, 10)}`;
      const record = {
        refundId,
        orderId: order.orderId,
        paymentId: payment.paymentId,
        amount: input.amount,
        currency: 'INR' as const,
        reason: input.reason,
        status: 'MOCK_REFUNDED' as const,
        idempotencyKey: ctx.idempotencyKey,
        createdAt: new Date().toISOString(),
      };

      store.refunds.set(refundId, record);
      order.refundableAmount = Math.max(0, order.refundableAmount - input.amount);
      order.updatedAt = record.createdAt;
      payment.refundedAmount += input.amount;
      payment.status = payment.refundedAmount >= payment.amount ? 'REFUNDED' : 'PARTIALLY_REFUNDED';

      return { ...record, remainingRefundableAmount: order.refundableAmount, simulated: true };
    },
  };

  // 6. updateOrderStatus
  const updateOrderStatus = {
    name: 'updateOrderStatus',
    version: '1.0.0',
    category: 'ORDER' as const,
    description:
      'Updates order status inside the allowlisted state enum and returns previous state.',
    reversibility: 'COMPENSATABLE' as const,
    baseRiskScore: 30,
    requiresApprovalByDefault: false,
    allowedRoles: [...WRITE_ROLES],
    inputSchema: z
      .object({
        orderId: z.string().trim().min(2).max(40),
        status: z.enum(['PLACED', 'DELIVERED', 'CANCELLED', 'REFUND_REQUESTED', 'REFUNDED']),
      })
      .strict(),
    evaluateRisk: (input: { status: string }): ToolRiskAssessment => ({
      riskLevel: input.status === 'CANCELLED' ? 'HIGH' : 'MEDIUM',
      riskScore: input.status === 'CANCELLED' ? 65 : 35,
      requiresApproval: input.status === 'CANCELLED',
      reasons: [`Order lifecycle mutation to "${input.status}".`],
    }),
    execute: (input: {
      orderId: string;
      status: 'PLACED' | 'DELIVERED' | 'CANCELLED' | 'REFUND_REQUESTED' | 'REFUNDED';
    }) => {
      const normalized = store.normalizeOrderId(input.orderId);
      const order = store.orders.get(normalized);
      if (!order) {
        throw new ToolDomainError('NOT_FOUND', `Order "${normalized}" was not found.`);
      }
      const previousStatus = order.status;
      order.status = input.status;
      order.updatedAt = new Date().toISOString();
      return {
        orderId: order.orderId,
        previousStatus,
        newStatus: order.status,
        updatedAt: order.updatedAt,
        simulated: true,
      };
    },
  };

  // 7. getCustomerDetails
  const getCustomerDetails = {
    name: 'getCustomerDetails',
    version: '1.0.0',
    category: 'CUSTOMER' as const,
    description: 'Read-only customer lookup with PII masked by default.',
    reversibility: 'COMPENSATABLE' as const,
    baseRiskScore: 10,
    requiresApprovalByDefault: false,
    allowedRoles: [...ALL_ROLES],
    inputSchema: z
      .object({
        customerId: z.string().trim().min(2).max(40),
        includeUnmaskedPii: z.boolean().default(false),
      })
      .strict(),
    evaluateRisk: (input: { includeUnmaskedPii: boolean }): ToolRiskAssessment => ({
      riskLevel: input.includeUnmaskedPii ? 'MEDIUM' : 'LOW',
      riskScore: input.includeUnmaskedPii ? 38 : 10,
      requiresApproval: false,
      reasons: [
        input.includeUnmaskedPii
          ? 'Unmasked PII access requested.'
          : 'Read-only masked customer lookup.',
      ],
    }),
    execute: (input: { customerId: string; includeUnmaskedPii: boolean }) => {
      const customer = store.customers.get(input.customerId.toUpperCase());
      if (!customer) {
        throw new ToolDomainError('NOT_FOUND', `Customer "${input.customerId}" was not found.`);
      }
      return {
        customerId: customer.customerId,
        name: customer.name,
        email: input.includeUnmaskedPii ? customer.email : maskEmail(customer.email),
        phone: input.includeUnmaskedPii ? customer.phone : maskPhone(customer.phone),
        city: customer.city,
        tier: customer.tier,
        piiMasked: !input.includeUnmaskedPii,
        simulated: true,
      };
    },
  };

  // 8. updateCustomerDetails (SENSITIVE — allowlisted fields + MUST HAVE APPROVAL)
  const updateCustomerDetails = {
    name: 'updateCustomerDetails',
    version: '1.0.0',
    category: 'CUSTOMER' as const,
    description: 'Updates allowlisted customer contact fields after human approval.',
    reversibility: 'COMPENSATABLE' as const,
    baseRiskScore: 62,
    requiresApprovalByDefault: true,
    allowedRoles: [...SENSITIVE_ROLES],
    inputSchema: z
      .object({
        customerId: z.string().trim().min(2).max(40),
        name: z.string().trim().min(2).max(120).optional(),
        email: z.string().email().max(160).optional(),
        phone: z.string().trim().min(6).max(32).optional(),
        city: z.string().trim().min(2).max(80).optional(),
      })
      .strict()
      .refine((v) => Boolean(v.name || v.email || v.phone || v.city), {
        message: 'Provide at least one updatable field (name, email, phone, or city).',
      }),
    evaluateRisk: () => ({
      riskLevel: 'HIGH' as const,
      riskScore: 64,
      requiresApproval: true,
      reasons: ['Mutating customer PII requires verified human approval.'],
    }),
    execute: (input: {
      customerId: string;
      name?: string;
      email?: string;
      phone?: string;
      city?: string;
    }) => {
      const customer = store.customers.get(input.customerId.toUpperCase());
      if (!customer) {
        throw new ToolDomainError('NOT_FOUND', `Customer "${input.customerId}" was not found.`);
      }
      const changedFields: string[] = [];
      if (input.name) {
        customer.name = input.name;
        changedFields.push('name');
      }
      if (input.email) {
        customer.email = input.email;
        changedFields.push('email');
      }
      if (input.phone) {
        customer.phone = input.phone;
        changedFields.push('phone');
      }
      if (input.city) {
        customer.city = input.city;
        changedFields.push('city');
      }
      customer.updatedAt = new Date().toISOString();
      return {
        customerId: customer.customerId,
        changedFields,
        updatedAt: customer.updatedAt,
        simulated: true,
      };
    },
  };

  // 9. prepareEmail
  const prepareEmail = {
    name: 'prepareEmail',
    version: '1.0.0',
    category: 'EMAIL' as const,
    description: 'Drafts an outbound email safely without dispatching anything.',
    reversibility: 'COMPENSATABLE' as const,
    baseRiskScore: 12,
    requiresApprovalByDefault: false,
    allowedRoles: [...WRITE_ROLES],
    inputSchema: z
      .object({
        to: z.string().email().max(160),
        subject: z.string().trim().min(3).max(200),
        body: z.string().trim().min(5).max(4000),
        template: z.string().trim().min(1).max(80).default('custom'),
      })
      .strict(),
    evaluateRisk: () => lowRisk(12, 'Draft preparation only; nothing is sent.'),
    execute: (input: { to: string; subject: string; body: string; template: string }) => {
      const draftId = `eml_draft_${randomUUID().replace(/-/g, '').slice(0, 10)}`;
      const draft = {
        messageId: draftId,
        to: maskEmail(input.to),
        subject: input.subject,
        body: input.body,
        template: input.template,
        status: 'DRAFT' as const,
        createdAt: new Date().toISOString(),
      };
      store.emailDrafts.set(draftId, draft);
      return { ...draft, dispatched: false, simulated: true };
    },
  };

  // 10. sendEmail (SENSITIVE — NON_REVERSIBLE + MUST HAVE APPROVAL)
  const sendEmail = {
    name: 'sendEmail',
    version: '1.0.0',
    category: 'EMAIL' as const,
    description: 'Dispatches a mock outbound email after human approval.',
    reversibility: 'NON_REVERSIBLE' as const,
    baseRiskScore: 45,
    requiresApprovalByDefault: true,
    allowedRoles: [...SENSITIVE_ROLES],
    inputSchema: z
      .object({
        to: z.string().email().max(160),
        subject: z.string().trim().min(3).max(200),
        body: z.string().trim().min(5).max(4000),
        template: z.string().trim().min(1).max(80).default('custom'),
      })
      .strict(),
    evaluateRisk: () => ({
      riskLevel: 'MEDIUM' as const,
      riskScore: 48,
      requiresApproval: true,
      reasons: ['Non-reversible outbound email requires human approval before dispatch.'],
    }),
    execute: (
      input: { to: string; subject: string; body: string; template: string },
      ctx: { idempotencyKey?: string },
    ) => {
      const messageId = `msg_mock_${randomUUID().replace(/-/g, '').slice(0, 10)}`;
      const record = {
        messageId,
        to: maskEmail(input.to),
        subject: input.subject,
        body: input.body,
        template: input.template,
        status: 'MOCK_SENT' as const,
        idempotencyKey: ctx.idempotencyKey,
        createdAt: new Date().toISOString(),
      };
      store.sentEmails.set(messageId, record);
      return {
        messageId: record.messageId,
        to: record.to,
        subject: record.subject,
        template: record.template,
        status: record.status,
        simulated: true,
      };
    },
  };

  return [
    getOrderDetails,
    checkPaymentStatus,
    checkRefundEligibility,
    prepareRefund,
    executeRefund,
    updateOrderStatus,
    getCustomerDetails,
    updateCustomerDetails,
    prepareEmail,
    sendEmail,
  ] as SafeToolDefinition<unknown, Record<string, unknown>>[];
}
