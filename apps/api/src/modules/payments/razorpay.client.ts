import { randomUUID } from 'node:crypto';
import {
  RazorpayIntegrationError,
  type CreateRefundInput,
  type PaymentProviderMode,
  type RazorpayPaymentAdapter,
  type RazorpayPaymentRecord,
  type RazorpayRefundRecord,
} from './razorpay.types';

const maskEmail = (email: unknown): string | null =>
  typeof email === 'string' && email.includes('@')
    ? email.replace(/^(.)[^@]*(@.*)$/, '$1***$2')
    : null;

const maskPhone = (phone: unknown): string | null =>
  typeof phone === 'string' && phone.length >= 4
    ? phone.replace(/(\d{2})\d+(\d{2})$/, '$1*****$2')
    : null;

function mapRazorpayPayment(
  raw: Record<string, unknown>,
  mode: PaymentProviderMode,
): RazorpayPaymentRecord {
  const amountPaise = Number(raw.amount ?? 0);
  const amountRefundedPaise = Number(raw.amount_refunded ?? 0);
  const createdUnix = Number(raw.created_at ?? Math.floor(Date.now() / 1000));

  return {
    id: String(raw.id ?? ''),
    orderId: typeof raw.order_id === 'string' ? raw.order_id : null,
    amountPaise,
    amountInr: amountPaise / 100,
    amountRefundedPaise,
    currency: String(raw.currency ?? 'INR'),
    status: String(raw.status ?? 'unknown'),
    method: typeof raw.method === 'string' ? raw.method : null,
    refundStatus: typeof raw.refund_status === 'string' ? raw.refund_status : null,
    captured: Boolean(raw.captured),
    emailMasked: maskEmail(raw.email),
    contactMasked: maskPhone(raw.contact),
    providerMode: mode,
    simulated: mode === 'MOCK',
    createdAt: new Date(createdUnix * 1000).toISOString(),
  };
}

function mapRazorpayRefund(
  raw: Record<string, unknown>,
  mode: PaymentProviderMode,
): RazorpayRefundRecord {
  const amountPaise = Number(raw.amount ?? 0);
  const createdUnix = Number(raw.created_at ?? Math.floor(Date.now() / 1000));
  const rawNotes = raw.notes && typeof raw.notes === 'object' ? (raw.notes as Record<string, unknown>) : {};
  const notes: Record<string, string> = {};
  for (const [k, v] of Object.entries(rawNotes)) {
    if (typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean') {
      notes[k] = String(v);
    }
  }

  return {
    id: String(raw.id ?? ''),
    paymentId: String(raw.payment_id ?? ''),
    amountPaise,
    amountInr: amountPaise / 100,
    currency: String(raw.currency ?? 'INR'),
    status: String(raw.status ?? 'pending'),
    receipt: typeof raw.receipt === 'string' ? raw.receipt : null,
    notes,
    providerMode: mode,
    simulated: mode === 'MOCK',
    createdAt: new Date(createdUnix * 1000).toISOString(),
  };
}

/**
 * Live Razorpay Test Mode HTTP adapter.
 * Strictly blocks any live-mode key (`rzp_live_*`) and classifies network/5xx
 * timeouts as OUTCOME_UNCERTAIN so callers reconcile instead of blind-retrying.
 */
export class RazorpayTestAdapter implements RazorpayPaymentAdapter {
  public readonly mode: PaymentProviderMode = 'RAZORPAY_TEST';
  private readonly authHeader: string;
  private readonly baseUrl: string;
  private readonly timeoutMs: number;

  constructor(params: {
    keyId: string;
    keySecret: string;
    baseUrl?: string;
    timeoutMs?: number;
  }) {
    if (/^rzp_live_/i.test(params.keyId.trim())) {
      throw new RazorpayIntegrationError(
        'LIVE_KEY_FORBIDDEN',
        'Live Razorpay keys (rzp_live_*) are strictly forbidden.',
        { statusCode: 403 },
      );
    }
    if (!/^rzp_test_/i.test(params.keyId.trim())) {
      throw new RazorpayIntegrationError(
        'CONFIG_ERROR',
        'Razorpay Test Mode requires a key starting with "rzp_test_".',
        { statusCode: 500 },
      );
    }
    this.authHeader = `Basic ${Buffer.from(`${params.keyId.trim()}:${params.keySecret.trim()}`).toString('base64')}`;
    this.baseUrl = (params.baseUrl ?? 'https://api.razorpay.com/v1').replace(/\/+$/, '');
    this.timeoutMs = params.timeoutMs ?? 15_000;
  }

  private async request<T>(
    path: string,
    init: RequestInit & { isMutation?: boolean } = {},
  ): Promise<T> {
    const { isMutation = false, ...rest } = init;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.timeoutMs);

    try {
      const res = await fetch(`${this.baseUrl}${path}`, {
        ...rest,
        signal: controller.signal,
        headers: {
          Authorization: this.authHeader,
          'Content-Type': 'application/json',
          ...(rest.headers as Record<string, string> | undefined),
        },
      });

      const body = (await res.json().catch(() => ({}))) as Record<string, unknown>;
      if (!res.ok) {
        const errObj = body.error as { description?: string } | undefined;
        const desc = errObj?.description ?? `Razorpay HTTP ${res.status}`;

        if (res.status === 404) {
          throw new RazorpayIntegrationError('PAYMENT_NOT_FOUND', desc, { statusCode: 404 });
        }
        // Mutations hitting 5xx / 408 / 429 may have committed server-side!
        if (isMutation && (res.status >= 500 || res.status === 408 || res.status === 429)) {
          throw new RazorpayIntegrationError(
            'OUTCOME_UNCERTAIN',
            `Uncertain refund outcome (${desc}). Reconcile existing refunds before retrying.`,
            { statusCode: 502, uncertain: true },
          );
        }
        throw new RazorpayIntegrationError('API_ERROR', desc, {
          statusCode: res.status >= 500 ? 502 : 400,
          uncertain: false,
        });
      }

      return body as T;
    } catch (err) {
      if (err instanceof RazorpayIntegrationError) throw err;
      const msg = err instanceof Error ? err.message : String(err);
      if (isMutation) {
        throw new RazorpayIntegrationError(
          'OUTCOME_UNCERTAIN',
          `Network/timeout error during Razorpay refund (${msg}). Reconcile before retrying.`,
          { statusCode: 504, uncertain: true },
        );
      }
      throw new RazorpayIntegrationError('API_ERROR', `Razorpay request failed: ${msg}`, {
        statusCode: 502,
      });
    } finally {
      clearTimeout(timer);
    }
  }

  public async fetchPayment(paymentId: string): Promise<RazorpayPaymentRecord> {
    const raw = await this.request<Record<string, unknown>>(
      `/payments/${encodeURIComponent(paymentId)}`,
    );
    return mapRazorpayPayment(raw, this.mode);
  }

  public async fetchRefundsForPayment(paymentId: string): Promise<RazorpayRefundRecord[]> {
    const raw = await this.request<{ items?: Record<string, unknown>[] }>(
      `/payments/${encodeURIComponent(paymentId)}/refunds`,
    );
    return (raw.items ?? []).map((item) => mapRazorpayRefund(item, this.mode));
  }

  public async fetchRefund(paymentId: string, refundId: string): Promise<RazorpayRefundRecord> {
    const raw = await this.request<Record<string, unknown>>(
      `/payments/${encodeURIComponent(paymentId)}/refunds/${encodeURIComponent(refundId)}`,
    );
    return mapRazorpayRefund(raw, this.mode);
  }

  public async createRefund(input: CreateRefundInput): Promise<RazorpayRefundRecord> {
    const raw = await this.request<Record<string, unknown>>(
      `/payments/${encodeURIComponent(input.paymentId)}/refund`,
      {
        method: 'POST',
        isMutation: true,
        body: JSON.stringify({
          amount: input.amountPaise,
          speed: 'normal',
          receipt: input.receipt.slice(0, 40),
          notes: {
            aegisIdempotencyKey: input.idempotencyKey,
            reason: input.reason.slice(0, 200),
            ...(input.workflowId ? { workflowId: input.workflowId } : {}),
            ...(input.stepId ? { stepId: input.stepId } : {}),
          },
        }),
      },
    );
    return mapRazorpayRefund(raw, this.mode);
  }
}

/**
 * Safe mock-mode fallback for hackathon demonstrations when RAZORPAY_MODE=mock.
 * Implements the exact same contract, eligibility rules, idempotency, and verification steps.
 */
export class MockRazorpayAdapter implements RazorpayPaymentAdapter {
  public readonly mode: PaymentProviderMode = 'MOCK';
  private readonly payments = new Map<string, RazorpayPaymentRecord>();
  private readonly refunds = new Map<string, RazorpayRefundRecord[]>();

  constructor() {
    this.seedDefaults();
  }

  private seedDefaults() {
    const nowIso = new Date(Date.now() - 2 * 24 * 60 * 60 * 1000).toISOString();
    this.payments.set('pay_demo_1024', {
      id: 'pay_demo_1024',
      orderId: 'order_demo_1024',
      amountPaise: 200_000, // ₹2,000.00
      amountInr: 2000,
      amountRefundedPaise: 0,
      currency: 'INR',
      status: 'captured',
      method: 'upi',
      refundStatus: null,
      captured: true,
      emailMasked: 'a***@aegis-demo.local',
      contactMasked: '98*****10',
      providerMode: 'MOCK',
      simulated: true,
      createdAt: nowIso,
    });
    this.refunds.set('pay_demo_1024', []);

    this.payments.set('pay_demo_partial', {
      id: 'pay_demo_partial',
      orderId: 'order_demo_2048',
      amountPaise: 500_000, // ₹5,000.00
      amountInr: 5000,
      amountRefundedPaise: 150_000, // ₹1,500 already refunded
      currency: 'INR',
      status: 'captured',
      method: 'card',
      refundStatus: 'partial',
      captured: true,
      emailMasked: 'c***@aegis-demo.local',
      contactMasked: '91*****42',
      providerMode: 'MOCK',
      simulated: true,
      createdAt: nowIso,
    });
    this.refunds.set('pay_demo_partial', [
      {
        id: 'rfnd_demo_prev_1',
        paymentId: 'pay_demo_partial',
        amountPaise: 150_000,
        amountInr: 1500,
        currency: 'INR',
        status: 'processed',
        receipt: 'rcpt_prev_2048',
        notes: { aegisIdempotencyKey: 'seed:prev:2048' },
        providerMode: 'MOCK',
        simulated: true,
        createdAt: new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString(),
      },
    ]);

    this.payments.set('pay_demo_failed', {
      id: 'pay_demo_failed',
      orderId: 'order_demo_9999',
      amountPaise: 100_000,
      amountInr: 1000,
      amountRefundedPaise: 0,
      currency: 'INR',
      status: 'failed',
      method: 'card',
      refundStatus: null,
      captured: false,
      emailMasked: 'u***@aegis-demo.local',
      contactMasked: '90*****00',
      providerMode: 'MOCK',
      simulated: true,
      createdAt: nowIso,
    });
    this.refunds.set('pay_demo_failed', []);
  }

  public async fetchPayment(paymentId: string): Promise<RazorpayPaymentRecord> {
    const payment = this.payments.get(paymentId);
    if (!payment) {
      throw new RazorpayIntegrationError(
        'PAYMENT_NOT_FOUND',
        `Mock payment "${paymentId}" was not found. Available demo IDs: pay_demo_1024, pay_demo_partial, pay_demo_failed.`,
        { statusCode: 404 },
      );
    }
    return { ...payment };
  }

  public async fetchRefundsForPayment(paymentId: string): Promise<RazorpayRefundRecord[]> {
    await this.fetchPayment(paymentId);
    return (this.refunds.get(paymentId) ?? []).map((r) => ({ ...r, notes: { ...r.notes } }));
  }

  public async fetchRefund(paymentId: string, refundId: string): Promise<RazorpayRefundRecord> {
    const list = await this.fetchRefundsForPayment(paymentId);
    const found = list.find((r) => r.id === refundId);
    if (!found) {
      throw new RazorpayIntegrationError(
        'PAYMENT_NOT_FOUND',
        `Mock refund "${refundId}" not found for payment "${paymentId}".`,
        { statusCode: 404 },
      );
    }
    return found;
  }

  public async createRefund(input: CreateRefundInput): Promise<RazorpayRefundRecord> {
    const payment = this.payments.get(input.paymentId);
    if (!payment) {
      throw new RazorpayIntegrationError(
        'PAYMENT_NOT_FOUND',
        `Mock payment "${input.paymentId}" not found.`,
        { statusCode: 404 },
      );
    }

    const existingList = this.refunds.get(input.paymentId) ?? [];
    // Simulate Razorpay deduplication if the exact idempotency key already created a refund
    const existingByKey = existingList.find(
      (r) => r.notes.aegisIdempotencyKey === input.idempotencyKey,
    );
    if (existingByKey) return { ...existingByKey };

    const remaining = payment.amountPaise - payment.amountRefundedPaise;
    if (input.amountPaise > remaining) {
      throw new RazorpayIntegrationError(
        'REFUND_INELIGIBLE',
        `Requested refund exceeds remaining refundable balance (₹${(remaining / 100).toFixed(2)}).`,
        { statusCode: 400 },
      );
    }

    const refund: RazorpayRefundRecord = {
      id: `rfnd_mock_${randomUUID().replace(/-/g, '').slice(0, 14)}`,
      paymentId: input.paymentId,
      amountPaise: input.amountPaise,
      amountInr: input.amountPaise / 100,
      currency: payment.currency,
      status: 'processed',
      receipt: input.receipt.slice(0, 40),
      notes: {
        aegisIdempotencyKey: input.idempotencyKey,
        reason: input.reason.slice(0, 200),
        ...(input.workflowId ? { workflowId: input.workflowId } : {}),
        ...(input.stepId ? { stepId: input.stepId } : {}),
      },
      providerMode: 'MOCK',
      simulated: true,
      createdAt: new Date().toISOString(),
    };

    existingList.push(refund);
    this.refunds.set(input.paymentId, existingList);
    payment.amountRefundedPaise += input.amountPaise;
    payment.refundStatus = payment.amountRefundedPaise >= payment.amountPaise ? 'full' : 'partial';

    return { ...refund };
  }
}
