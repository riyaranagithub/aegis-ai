export interface MockOrderRecord {
  orderId: string;
  customerId: string;
  paymentId: string;
  amount: number;
  currency: 'INR';
  status: 'PLACED' | 'DELIVERED' | 'CANCELLED' | 'REFUND_REQUESTED' | 'REFUNDED';
  purchasedAt: string;
  refundWindowDays: number;
  refundableAmount: number;
  items: Array<{ sku: string; name: string; quantity: number; price: number }>;
  updatedAt: string;
}

export interface MockPaymentRecord {
  paymentId: string;
  orderId: string;
  amount: number;
  currency: 'INR';
  status: 'PENDING' | 'PAID' | 'FAILED' | 'REFUNDED' | 'PARTIALLY_REFUNDED';
  method: 'UPI' | 'CARD' | 'NETBANKING';
  refundedAmount: number;
  capturedAt: string;
}

export interface MockCustomerRecord {
  customerId: string;
  name: string;
  email: string;
  phone: string;
  city: string;
  tier: 'STANDARD' | 'VIP';
  updatedAt: string;
}

export interface MockRefundRecord {
  refundId: string;
  orderId: string;
  paymentId: string;
  amount: number;
  currency: 'INR';
  reason: string;
  status: 'MOCK_REFUNDED';
  idempotencyKey?: string;
  createdAt: string;
}

export interface MockEmailRecord {
  messageId: string;
  to: string;
  subject: string;
  body: string;
  template: string;
  status: 'DRAFT' | 'MOCK_SENT';
  idempotencyKey?: string;
  createdAt: string;
}

/**
 * Controlled in-memory data repository for mock tool execution.
 * Tools access ONLY these typed methods — never raw SQL or unrestricted DB queries.
 */
export class MockToolDataStore {
  public readonly orders = new Map<string, MockOrderRecord>();
  public readonly payments = new Map<string, MockPaymentRecord>();
  public readonly customers = new Map<string, MockCustomerRecord>();
  public readonly refunds = new Map<string, MockRefundRecord>();
  public readonly preparedRefunds = new Map<string, Record<string, unknown>>();
  public readonly emailDrafts = new Map<string, MockEmailRecord>();
  public readonly sentEmails = new Map<string, MockEmailRecord>();

  constructor() {
    this.seed();
  }

  public seed(): void {
    this.orders.clear();
    this.payments.clear();
    this.customers.clear();
    this.refunds.clear();
    this.preparedRefunds.clear();
    this.emailDrafts.clear();
    this.sentEmails.clear();

    this.customers.set('CUST-101', {
      customerId: 'CUST-101',
      name: 'Aarav Patel',
      email: 'aarav.patel@example.com',
      phone: '+91-98000-00101',
      city: 'Bengaluru',
      tier: 'VIP',
      updatedAt: '2026-12-18T10:00:00Z',
    });

    this.customers.set('CUST-102', {
      customerId: 'CUST-102',
      name: 'Meera Nair',
      email: 'meera.nair@example.com',
      phone: '+91-98000-00102',
      city: 'Mumbai',
      tier: 'STANDARD',
      updatedAt: '2026-12-19T14:20:00Z',
    });

    // Matches the canonical refund demo prompt: "Refund ₹2,000 for order #1024"
    this.orders.set('ORD-1024', {
      orderId: 'ORD-1024',
      customerId: 'CUST-101',
      paymentId: 'pay_mock_1024',
      amount: 2000,
      currency: 'INR',
      status: 'DELIVERED',
      purchasedAt: '2026-12-18T09:15:00Z',
      refundWindowDays: 14,
      refundableAmount: 2000,
      items: [{ sku: 'SKU-HEADSET-01', name: 'Wireless Studio Headset', quantity: 1, price: 2000 }],
      updatedAt: '2026-12-19T12:00:00Z',
    });

    this.payments.set('pay_mock_1024', {
      paymentId: 'pay_mock_1024',
      orderId: 'ORD-1024',
      amount: 2000,
      currency: 'INR',
      status: 'PAID',
      method: 'UPI',
      refundedAmount: 0,
      capturedAt: '2026-12-18T09:16:00Z',
    });

    this.orders.set('ORD-4821', {
      orderId: 'ORD-4821',
      customerId: 'CUST-102',
      paymentId: 'pay_mock_4821',
      amount: 2500,
      currency: 'INR',
      status: 'DELIVERED',
      purchasedAt: '2026-12-15T11:30:00Z',
      refundWindowDays: 14,
      refundableAmount: 2500,
      items: [{ sku: 'SKU-KEYB-02', name: 'Mechanical Keyboard', quantity: 1, price: 2500 }],
      updatedAt: '2026-12-17T16:40:00Z',
    });

    this.payments.set('pay_mock_4821', {
      paymentId: 'pay_mock_4821',
      orderId: 'ORD-4821',
      amount: 2500,
      currency: 'INR',
      status: 'PAID',
      method: 'CARD',
      refundedAmount: 0,
      capturedAt: '2026-12-15T11:31:00Z',
    });
  }

  public normalizeOrderId(orderId: string): string {
    const cleaned = orderId.trim().replace(/^#/, '');
    return cleaned.toUpperCase().startsWith('ORD-') ? cleaned.toUpperCase() : `ORD-${cleaned}`;
  }
}

export class ToolDomainError extends Error {
  constructor(
    public readonly code: 'NOT_FOUND' | 'BUSINESS_ERROR',
    message: string,
  ) {
    super(message);
    this.name = 'ToolDomainError';
  }
}

export const defaultMockToolStore = new MockToolDataStore();
