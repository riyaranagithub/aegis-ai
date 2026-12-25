export type PaymentProviderMode = 'MOCK' | 'RAZORPAY_TEST';

export interface RazorpayPaymentRecord {
  id: string;
  orderId: string | null;
  amountPaise: number;
  amountInr: number;
  amountRefundedPaise: number;
  currency: string;
  status: string;
  method: string | null;
  refundStatus: string | null;
  captured: boolean;
  emailMasked: string | null;
  contactMasked: string | null;
  providerMode: PaymentProviderMode;
  simulated: boolean;
  createdAt: string;
}

export interface RazorpayRefundRecord {
  id: string;
  paymentId: string;
  amountPaise: number;
  amountInr: number;
  currency: string;
  status: string;
  receipt: string | null;
  notes: Record<string, string>;
  providerMode: PaymentProviderMode;
  simulated: boolean;
  createdAt: string;
}

export interface RefundEligibilityResult {
  eligible: boolean;
  paymentId: string;
  requestedAmountInr: number;
  requestedAmountPaise: number;
  originalAmountPaise: number;
  alreadyRefundedPaise: number;
  pendingRefundPaise: number;
  remainingRefundablePaise: number;
  currency: string;
  paymentStatus: string;
  reasons: string[];
  providerMode: PaymentProviderMode;
  simulated: boolean;
  checkedAt: string;
}

export interface PreparedRefundRequest {
  paymentId: string;
  amountInr: number;
  amountPaise: number;
  currency: string;
  reason: string;
  receipt: string;
  idempotencyKey: string;
  actionPayloadHash: string;
  workflowId: string | null;
  stepId: string | null;
  eligibility: RefundEligibilityResult;
  requiresApproval: true;
  providerMode: PaymentProviderMode;
  simulated: boolean;
  preparedAt: string;
}

export interface ExecutedRefundResult {
  refund: RazorpayRefundRecord;
  verifiedViaLookup: boolean;
  idempotencyKey: string;
  idempotencySource: 'EXECUTED' | 'CACHED' | 'RECONCILED';
  approvalId: string;
  providerMode: PaymentProviderMode;
  simulated: boolean;
  executedAt: string;
}

export type RazorpayErrorCode =
  | 'LIVE_KEY_FORBIDDEN'
  | 'CONFIG_ERROR'
  | 'PAYMENT_NOT_FOUND'
  | 'REFUND_INELIGIBLE'
  | 'APPROVAL_REQUIRED'
  | 'APPROVAL_INVALID'
  | 'API_ERROR'
  | 'OUTCOME_UNCERTAIN';

export class RazorpayIntegrationError extends Error {
  public readonly code: RazorpayErrorCode;
  public readonly statusCode: number;
  public readonly uncertain: boolean;

  constructor(
    code: RazorpayErrorCode,
    message: string,
    options?: { statusCode?: number; uncertain?: boolean },
  ) {
    super(message);
    this.name = 'RazorpayIntegrationError';
    this.code = code;
    this.statusCode = options?.statusCode ?? 400;
    this.uncertain = options?.uncertain ?? code === 'OUTCOME_UNCERTAIN';
  }
}

export interface CreateRefundInput {
  paymentId: string;
  amountPaise: number;
  receipt: string;
  idempotencyKey: string;
  reason: string;
  workflowId?: string | null;
  stepId?: string | null;
}

export interface RazorpayPaymentAdapter {
  readonly mode: PaymentProviderMode;
  fetchPayment(paymentId: string): Promise<RazorpayPaymentRecord>;
  fetchRefundsForPayment(paymentId: string): Promise<RazorpayRefundRecord[]>;
  fetchRefund(paymentId: string, refundId: string): Promise<RazorpayRefundRecord>;
  createRefund(input: CreateRefundInput): Promise<RazorpayRefundRecord>;
}
