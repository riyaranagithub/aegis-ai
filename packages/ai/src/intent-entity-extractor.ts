import type { ExtractedEntities } from './schemas';

export interface ExtractionResult {
  intentCategory: string;
  userIntent: string;
  entities: ExtractedEntities;
  missingInformation: string[];
  clarificationQuestion: string | null;
}

export function extractEntitiesFromPrompt(prompt: string): ExtractedEntities {
  const orderMatch = prompt.match(
    /\border\s*(?:#|id|number|no\.?)?\s*((?=[A-Za-z0-9-]*\d)[A-Za-z0-9-]{2,24})\b/i,
  );
  const hashOrderMatch = !orderMatch ? prompt.match(/#(\d{2,12})\b/) : null;
  const rawOrder = orderMatch?.[1] ?? hashOrderMatch?.[1] ?? null;
  const orderId = rawOrder ?? null;

  const invoiceMatch = prompt.match(/\b(INV[-_]?[A-Za-z0-9]+)\b/i);
  const paymentMatch = prompt.match(/\b(pay_[A-Za-z0-9_]+)\b/i);
  const emailMatch = prompt.match(/\b([A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,})\b/);
  const channelMatch = prompt.match(/(#[a-z][a-z0-9_-]{1,40})\b/i);

  const normalized = prompt.replace(/,/g, '');
  const currencyAmountMatch = normalized.match(
    /(?:₹|rs\.?|inr|\$|usd|eur|€)\s*(\d+(?:\.\d{1,2})?)/i,
  );
  const plainAmountAfterVerb = !currencyAmountMatch
    ? normalized.match(/\b(?:refund|charge|credit|pay)\s+(\d+(?:\.\d{1,2})?)\b/i)
    : null;
  const amountRaw = currencyAmountMatch?.[1] ?? plainAmountAfterVerb?.[1];
  const amount = amountRaw ? Number(amountRaw) : null;

  let currency: string | null = null;
  if (amount !== null) {
    if (/\$|\busd\b/i.test(prompt)) currency = 'USD';
    else if (/€|\beur\b/i.test(prompt)) currency = 'EUR';
    else currency = 'INR';
  }

  const bulkMatch = prompt.match(/\b(\d{1,4})\s+(?:accounts|users|customers|recipients|vip)\b/i);
  const sendConfirmationEmail =
    /\b(email|mail|confirmation email|notify.*customer|receipt)\b/i.test(prompt);

  return {
    orderId: orderId ? (orderId.startsWith('ORD-') ? orderId : orderId) : null,
    invoiceId: invoiceMatch?.[1] ?? null,
    paymentId: paymentMatch?.[1] ?? null,
    amount: amount !== null && Number.isFinite(amount) && amount > 0 ? amount : null,
    currency,
    email: emailMatch?.[1] ?? null,
    reason: null,
    targetChannel: channelMatch?.[1] && !/^#\d+$/.test(channelMatch[1]) ? channelMatch[1] : null,
    recipientCount: bulkMatch?.[1] ? Number(bulkMatch[1]) : null,
    sendConfirmationEmail,
  };
}

export function analyzePrompt(prompt: string): ExtractionResult {
  const lower = prompt.toLowerCase();
  const entities = extractEntitiesFromPrompt(prompt);

  // Refund intent
  if (/\brefund\b/i.test(lower)) {
    const missing: string[] = [];
    if (!entities.orderId && !entities.paymentId) missing.push('orderId');
    if (entities.amount === null) missing.push('amount');

    if (missing.length > 0) {
      const readable = missing.map((f) =>
        f === 'orderId' ? 'order ID (or payment ID)' : 'refund amount',
      );
      return {
        intentCategory: entities.sendConfirmationEmail ? 'ORDER_REFUND_AND_NOTIFY' : 'ORDER_REFUND',
        userIntent: 'Process a customer refund',
        entities,
        missingInformation: missing,
        clarificationQuestion: `Before I can draft a safe refund plan, please provide the missing ${readable.join(' and ')}.`,
      };
    }

    return {
      intentCategory: entities.sendConfirmationEmail ? 'ORDER_REFUND_AND_NOTIFY' : 'ORDER_REFUND',
      userIntent: entities.sendConfirmationEmail
        ? `Refund ${entities.currency === 'INR' ? '₹' : `${entities.currency ?? ''} `}${entities.amount} for order #${entities.orderId ?? entities.paymentId} and send a confirmation email`
        : `Refund ${entities.currency === 'INR' ? '₹' : `${entities.currency ?? ''} `}${entities.amount} for order #${entities.orderId ?? entities.paymentId}`,
      entities,
      missingInformation: [],
      clarificationQuestion: null,
    };
  }

  // Charge / credit intent
  if (/\b(charge|credit)\b/i.test(lower)) {
    const missing: string[] = [];
    if (entities.amount === null) missing.push('amount');
    if (missing.length > 0) {
      return {
        intentCategory: 'PAYMENT_CHARGE',
        userIntent: 'Execute a payment charge or credit',
        entities,
        missingInformation: missing,
        clarificationQuestion:
          'Please specify the exact monetary amount before I prepare a payment plan.',
      };
    }
    return {
      intentCategory: 'PAYMENT_CHARGE',
      userIntent: `Process payment/credit of ${entities.currency ?? 'INR'} ${entities.amount}`,
      entities,
      missingInformation: [],
      clarificationQuestion: null,
    };
  }

  // Standalone email intent
  if (/\bsend\b.*\b(email|mail)\b/i.test(lower)) {
    const missing: string[] = [];
    if (!entities.email && !entities.orderId) missing.push('email');
    if (missing.length > 0) {
      return {
        intentCategory: 'SEND_EMAIL',
        userIntent: 'Send an outbound email',
        entities,
        missingInformation: missing,
        clarificationQuestion:
          'Please provide the recipient email address (or an order ID so I can plan a lookup step first).',
      };
    }
    return {
      intentCategory: 'SEND_EMAIL',
      userIntent: `Send email to ${entities.email ?? `customer of order #${entities.orderId}`}`,
      entities,
      missingInformation: [],
      clarificationQuestion: null,
    };
  }

  // Lookup / Ticket fallback
  return {
    intentCategory: 'SUPPORT_TICKET',
    userIntent: 'Look up record details and create a support ticket',
    entities,
    missingInformation: [],
    clarificationQuestion: null,
  };
}
