import { createHash, randomUUID } from 'node:crypto';
import { appendAuditLog, idempotencyStore, prisma } from '@aegis/db';
import { env, getRazorpayCredentials } from '../../config/env';
import { emitWorkflowSnapshot } from '../../realtime/socket-server';
import { MockRazorpayAdapter, RazorpayTestAdapter } from './razorpay.client';
import {
  RazorpayIntegrationError,
  type ExecutedRefundResult,
  type PreparedRefundRequest,
  type RazorpayPaymentAdapter,
  type RazorpayPaymentRecord,
  type RazorpayRefundRecord,
  type RefundEligibilityResult,
} from './razorpay.types';

export interface PaymentActor {
  userId: string;
  email?: string;
  role: string;
}

function stableHash(value: unknown): string {
  return `sha256:${createHash('sha256').update(JSON.stringify(value)).digest('hex')}`;
}

function toPaise(amountInr: number): number {
  if (!Number.isFinite(amountInr) || amountInr <= 0) {
    throw new RazorpayIntegrationError(
      'REFUND_INELIGIBLE',
      'Refund amount must be a positive finite INR number.',
      { statusCode: 400 },
    );
  }
  return Math.round(amountInr * 100);
}

function createConfiguredAdapter(): RazorpayPaymentAdapter {
  if (env.razorpayMode === 'test') {
    const creds = getRazorpayCredentials();
    if (!creds) {
      throw new RazorpayIntegrationError(
        'CONFIG_ERROR',
        'RAZORPAY_MODE=test requires RAZORPAY_KEY_ID (rzp_test_*) and RAZORPAY_KEY_SECRET.',
        { statusCode: 500 },
      );
    }
    return new RazorpayTestAdapter({
      keyId: creds.keyId,
      keySecret: creds.keySecret,
      baseUrl: env.razorpayBaseUrl,
      timeoutMs: env.razorpayTimeoutMs,
    });
  }
  return new MockRazorpayAdapter();
}

/**
 * Backend governance gate for all Razorpay Test Mode & Mock payment operations.
 * The LLM MUST NEVER call Razorpay directly — every refund requires:
 *   1. Independent PostgreSQL approval verification (APPROVED, unexpired, scoped).
 *   2. Fresh payment lookup & eligibility check immediately prior to execution.
 *   3. Persistent PostgreSQL idempotency + crash/timeout reconciliation.
 *   4. Post-execution external verification lookup.
 */
export class PaymentGovernanceService {
  private readonly adapter: RazorpayPaymentAdapter;

  constructor(adapter: RazorpayPaymentAdapter = createConfiguredAdapter()) {
    this.adapter = adapter;
  }

  public getStatus() {
    return {
      providerMode: this.adapter.mode,
      simulated: this.adapter.mode === 'MOCK',
      testCredentialsConfigured: env.razorpayTestCredentialsConfigured,
      liveCredentialsBlocked: true,
    };
  }

  public async lookupPayment(params: {
    paymentId: string;
    actor: PaymentActor;
    workflowId?: string | null;
  }): Promise<{ payment: RazorpayPaymentRecord; refunds: RazorpayRefundRecord[] }> {
    const [payment, refunds] = await Promise.all([
      this.adapter.fetchPayment(params.paymentId),
      this.adapter.fetchRefundsForPayment(params.paymentId),
    ]);

    await appendAuditLog({
      workflowId: params.workflowId ?? null,
      actorId: params.actor.userId,
      actorType: 'USER',
      actorLabel: params.actor.email ?? params.actor.userId,
      action: 'payment.lookup',
      resourceType: 'payment',
      resourceId: payment.id,
      details: {
        paymentId: payment.id,
        status: payment.status,
        amountPaise: payment.amountPaise,
        amountRefundedPaise: payment.amountRefundedPaise,
        refundCount: refunds.length,
        providerMode: this.adapter.mode,
      },
    });

    return { payment, refunds };
  }

  public async checkRefundEligibility(params: {
    paymentId: string;
    amountInr: number;
    actor: PaymentActor;
    workflowId?: string | null;
  }): Promise<RefundEligibilityResult> {
    const requestedAmountPaise = toPaise(params.amountInr);
    const [payment, refunds] = await Promise.all([
      this.adapter.fetchPayment(params.paymentId),
      this.adapter.fetchRefundsForPayment(params.paymentId),
    ]);

    const pendingRefundPaise = refunds
      .filter((r) => r.status === 'pending' || r.status === 'created')
      .reduce((sum, r) => sum + r.amountPaise, 0);

    const remainingRefundablePaise = Math.max(
      0,
      payment.amountPaise - payment.amountRefundedPaise - pendingRefundPaise,
    );

    const reasons: string[] = [];
    if (!payment.captured || payment.status !== 'captured') {
      reasons.push(`Payment status "${payment.status}" is not captured/refundable.`);
    }
    if (payment.currency !== 'INR') {
      reasons.push(`Unsupported currency "${payment.currency}" (only INR supported).`);
    }
    if (requestedAmountPaise > remainingRefundablePaise) {
      reasons.push(
        `Requested ₹${(requestedAmountPaise / 100).toFixed(2)} exceeds remaining refundable balance ₹${(remainingRefundablePaise / 100).toFixed(2)}.`,
      );
    }

    const result: RefundEligibilityResult = {
      eligible: reasons.length === 0,
      paymentId: payment.id,
      requestedAmountInr: requestedAmountPaise / 100,
      requestedAmountPaise,
      originalAmountPaise: payment.amountPaise,
      alreadyRefundedPaise: payment.amountRefundedPaise,
      pendingRefundPaise,
      remainingRefundablePaise,
      currency: payment.currency,
      paymentStatus: payment.status,
      reasons,
      providerMode: this.adapter.mode,
      simulated: this.adapter.mode === 'MOCK',
      checkedAt: new Date().toISOString(),
    };

    await appendAuditLog({
      workflowId: params.workflowId ?? null,
      actorId: params.actor.userId,
      actorType: 'USER',
      actorLabel: params.actor.email ?? params.actor.userId,
      action: 'refund.eligibility_checked',
      resourceType: 'payment',
      resourceId: payment.id,
      details: {
        paymentId: payment.id,
        eligible: result.eligible,
        requestedAmountPaise,
        remainingRefundablePaise,
        reasons,
        providerMode: this.adapter.mode,
      },
    });

    return result;
  }

  /**
   * Builds a safe, immutable refund draft + SHA-256 payload hash.
   * Performs ZERO external payment writes.
   */
  public async prepareRefund(params: {
    paymentId: string;
    amountInr: number;
    reason: string;
    workflowId?: string | null;
    stepId?: string | null;
    idempotencyKey?: string;
    actor: PaymentActor;
  }): Promise<PreparedRefundRequest> {
    const eligibility = await this.checkRefundEligibility({
      paymentId: params.paymentId,
      amountInr: params.amountInr,
      actor: params.actor,
      workflowId: params.workflowId,
    });

    if (!eligibility.eligible) {
      throw new RazorpayIntegrationError(
        'REFUND_INELIGIBLE',
        `Refund is ineligible: ${eligibility.reasons.join(' ')}`,
        { statusCode: 400 },
      );
    }

    const idempotencyKey =
      params.idempotencyKey?.trim() ||
      `refund:${params.workflowId ?? 'standalone'}:${params.paymentId}:${eligibility.requestedAmountPaise}:${randomUUID().slice(0, 8)}`;

    const receipt = `aegis_${createHash('sha256').update(idempotencyKey).digest('hex').slice(0, 20)}`;
    const canonicalPayload = {
      paymentId: params.paymentId,
      amountPaise: eligibility.requestedAmountPaise,
      currency: eligibility.currency,
      reason: params.reason.trim(),
      workflowId: params.workflowId ?? null,
      stepId: params.stepId ?? null,
      receipt,
      idempotencyKey,
    };

    const actionPayloadHash = stableHash(canonicalPayload);

    const prepared: PreparedRefundRequest = {
      paymentId: params.paymentId,
      amountInr: eligibility.requestedAmountInr,
      amountPaise: eligibility.requestedAmountPaise,
      currency: eligibility.currency,
      reason: params.reason.trim(),
      receipt,
      idempotencyKey,
      actionPayloadHash,
      workflowId: params.workflowId ?? null,
      stepId: params.stepId ?? null,
      eligibility,
      requiresApproval: true,
      providerMode: this.adapter.mode,
      simulated: this.adapter.mode === 'MOCK',
      preparedAt: new Date().toISOString(),
    };

    await appendAuditLog({
      workflowId: params.workflowId ?? null,
      actorId: params.actor.userId,
      actorType: 'USER',
      actorLabel: params.actor.email ?? params.actor.userId,
      action: 'refund.prepared',
      resourceType: 'payment',
      resourceId: params.paymentId,
      details: {
        paymentId: params.paymentId,
        amountPaise: prepared.amountPaise,
        receipt,
        idempotencyKey,
        actionPayloadHash,
        requiresApproval: true,
        providerMode: this.adapter.mode,
      },
    });

    return prepared;
  }

  /**
   * Executes a refund strictly AFTER independently verifying PostgreSQL approval,
   * re-checking refund eligibility, guarding with persistent idempotency, and
   * verifying the resulting refund record via lookup.
   */
  public async executeApprovedRefund(params: {
    approvalId: string;
    paymentId: string;
    amountInr: number;
    reason: string;
    idempotencyKey: string;
    receipt?: string;
    workflowId?: string | null;
    stepId?: string | null;
    actor: PaymentActor;
  }): Promise<ExecutedRefundResult> {
    if (!params.approvalId?.trim()) {
      throw new RazorpayIntegrationError(
        'APPROVAL_REQUIRED',
        'Explicit human approvalId is required before executing any refund.',
        { statusCode: 403 },
      );
    }

    // 1. Independently verify approval record in PostgreSQL (never trust caller/LLM!)
    const approval = await prisma.approval.findUnique({
      where: { id: params.approvalId },
    });

    if (!approval) {
      throw new RazorpayIntegrationError(
        'APPROVAL_INVALID',
        `Approval "${params.approvalId}" was not found in PostgreSQL.`,
        { statusCode: 403 },
      );
    }
    if (approval.status !== 'APPROVED') {
      throw new RazorpayIntegrationError(
        'APPROVAL_INVALID',
        `Approval "${params.approvalId}" is "${approval.status}", not "APPROVED".`,
        { statusCode: 403 },
      );
    }
    if (approval.expiresAt.getTime() <= Date.now()) {
      throw new RazorpayIntegrationError(
        'APPROVAL_INVALID',
        `Approval "${params.approvalId}" has expired and cannot authorize a refund.`,
        { statusCode: 403 },
      );
    }
    if (params.workflowId && approval.workflowId !== params.workflowId) {
      throw new RazorpayIntegrationError(
        'APPROVAL_INVALID',
        'Approval does not belong to the requested workflow.',
        { statusCode: 403 },
      );
    }
    if (params.stepId && approval.stepId && approval.stepId !== params.stepId) {
      throw new RazorpayIntegrationError(
        'APPROVAL_INVALID',
        'Approval does not belong to the requested workflow step.',
        { statusCode: 403 },
      );
    }
    if (approval.toolName !== 'executeRefund') {
      throw new RazorpayIntegrationError(
        'APPROVAL_INVALID',
        `Approval tool "${approval.toolName}" is not valid for executeRefund.`,
        { statusCode: 403 },
      );
    }
    if (
      env.blockSelfApproval &&
      approval.decidedById &&
      approval.decidedById === approval.requestedById
    ) {
      throw new RazorpayIntegrationError(
        'APPROVAL_INVALID',
        'Separation of duties violation: requester cannot approve their own refund.',
        { statusCode: 403 },
      );
    }

    await appendAuditLog({
      workflowId: approval.workflowId,
      actorId: params.actor.userId,
      actorType: 'USER',
      actorLabel: params.actor.email ?? params.actor.userId,
      action: 'refund.approval_verified',
      resourceType: 'approval',
      resourceId: approval.id,
      details: {
        approvalId: approval.id,
        paymentId: params.paymentId,
        decidedById: approval.decidedById,
        providerMode: this.adapter.mode,
      },
    });

    const amountPaise = toPaise(params.amountInr);
    const receipt =
      params.receipt?.trim() ||
      `aegis_${createHash('sha256').update(params.idempotencyKey).digest('hex').slice(0, 20)}`;

    // 2. Execute with persistent PostgreSQL idempotency + crash/timeout reconciliation
    const guarded = await idempotencyStore.executeWithReconciliation<{
      refund: RazorpayRefundRecord;
      verifiedViaLookup: boolean;
    }>({
      idempotencyKey: params.idempotencyKey,
      scope: 'payment.refund',
      operationName: 'executeRefund',
      payload: { paymentId: params.paymentId, amountPaise, receipt },
      workerId: params.actor.userId,
      workflowId: approval.workflowId,
      stepId: approval.stepId,
      reconcile: async () => {
        try {
          const existingRefunds = await this.adapter.fetchRefundsForPayment(params.paymentId);
          const match = existingRefunds.find(
            (r) => r.notes.aegisIdempotencyKey === params.idempotencyKey || r.receipt === receipt,
          );
          if (match) {
            return {
              status: 'CONFIRMED_EXECUTED',
              externalRefId: match.id,
              output: { refund: match, verifiedViaLookup: true },
            };
          }
          return { status: 'CONFIRMED_NOT_EXECUTED' };
        } catch (err) {
          return {
            status: 'UNCERTAIN',
            reason: err instanceof Error ? err.message : String(err),
          };
        }
      },
      execute: async () => {
        // Re-check eligibility immediately before mutating external payment provider
        const eligibility = await this.checkRefundEligibility({
          paymentId: params.paymentId,
          amountInr: params.amountInr,
          actor: params.actor,
          workflowId: approval.workflowId,
        });
        if (!eligibility.eligible) {
          throw new RazorpayIntegrationError(
            'REFUND_INELIGIBLE',
            `Refund blocked at execution-time revalidation: ${eligibility.reasons.join(' ')}`,
            { statusCode: 400 },
          );
        }

        await appendAuditLog({
          workflowId: approval.workflowId,
          actorId: params.actor.userId,
          actorType: 'USER',
          actorLabel: params.actor.email ?? params.actor.userId,
          action: 'refund.execution_started',
          resourceType: 'payment',
          resourceId: params.paymentId,
          details: {
            paymentId: params.paymentId,
            amountPaise,
            receipt,
            idempotencyKey: params.idempotencyKey,
            approvalId: approval.id,
            providerMode: this.adapter.mode,
          },
        });

        const createdRefund = await this.adapter.createRefund({
          paymentId: params.paymentId,
          amountPaise,
          receipt,
          idempotencyKey: params.idempotencyKey,
          reason: params.reason,
          workflowId: approval.workflowId,
          stepId: approval.stepId,
        });

        // Verify external result independently via lookup
        let verifiedRefund = createdRefund;
        let verifiedViaLookup = false;
        try {
          verifiedRefund = await this.adapter.fetchRefund(params.paymentId, createdRefund.id);
          verifiedViaLookup = true;
        } catch {
          // Refund creation succeeded; post-verification lookup was unavailable
          verifiedViaLookup = false;
        }

        return {
          externalRefId: verifiedRefund.id,
          output: { refund: verifiedRefund, verifiedViaLookup },
        };
      },
    });

    await appendAuditLog({
      workflowId: approval.workflowId,
      actorId: params.actor.userId,
      actorType: 'SYSTEM',
      actorLabel: 'payment-governance',
      action:
        guarded.source === 'RECONCILED' ? 'refund.reconciled' : 'refund.execution_verified',
      resourceType: 'refund',
      resourceId: guarded.output.refund.id,
      details: {
        refundId: guarded.output.refund.id,
        paymentId: guarded.output.refund.paymentId,
        amountPaise: guarded.output.refund.amountPaise,
        status: guarded.output.refund.status,
        verifiedViaLookup: guarded.output.verifiedViaLookup,
        idempotencyKey: params.idempotencyKey,
        idempotencySource: guarded.source,
        approvalId: approval.id,
        providerMode: this.adapter.mode,
      },
    });

    await emitWorkflowSnapshot(approval.workflowId, 'refund.executed');

    return {
      refund: guarded.output.refund,
      verifiedViaLookup: guarded.output.verifiedViaLookup,
      idempotencyKey: params.idempotencyKey,
      idempotencySource: guarded.source,
      approvalId: approval.id,
      providerMode: this.adapter.mode,
      simulated: this.adapter.mode === 'MOCK',
      executedAt: new Date().toISOString(),
    };
  }

  /**
   * Reconciles an uncertain/in-flight refund strictly via read-only Razorpay lookup.
   */
  public async reconcileRefund(params: {
    paymentId: string;
    idempotencyKey: string;
    receipt?: string;
    actor: PaymentActor;
    workflowId?: string | null;
  }) {
    const existingRefunds = await this.adapter.fetchRefundsForPayment(params.paymentId);
    const match = existingRefunds.find(
      (r) =>
        r.notes.aegisIdempotencyKey === params.idempotencyKey ||
        (params.receipt && r.receipt === params.receipt),
    );

    if (match) {
      const existingRecord = await prisma.idempotencyRecord.findUnique({
        where: { idempotencyKey: params.idempotencyKey },
      });
      if (existingRecord && existingRecord.status !== 'COMPLETED' && existingRecord.status !== 'RECONCILED_COMPLETED') {
        await idempotencyStore.markCompleted({
          idempotencyKey: params.idempotencyKey,
          responsePayload: { refund: match, verifiedViaLookup: true },
          externalRefId: match.id,
          reconciled: true,
        });
      }

      await appendAuditLog({
        workflowId: params.workflowId ?? null,
        actorId: params.actor.userId,
        actorType: 'SYSTEM',
        actorLabel: 'payment-governance',
        action: 'refund.reconciled',
        resourceType: 'refund',
        resourceId: match.id,
        details: {
          paymentId: params.paymentId,
          refundId: match.id,
          status: match.status,
          outcome: 'CONFIRMED_EXECUTED',
          providerMode: this.adapter.mode,
        },
      });

      return { outcome: 'CONFIRMED_EXECUTED' as const, refund: match, providerMode: this.adapter.mode };
    }

    return { outcome: 'NOT_FOUND' as const, refund: null, providerMode: this.adapter.mode };
  }
}

export const paymentGovernanceService = new PaymentGovernanceService();
