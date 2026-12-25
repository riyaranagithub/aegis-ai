export type EmailProviderMode = 'MOCK' | 'RESEND';

export type EmailTemplateKind =
  | 'refund_confirmation'
  | 'workflow_update'
  | 'correction_notice'
  | 'custom';

export interface EmailPreviewPayload {
  from: string;
  to: string;
  recipientMasked: string;
  subject: string;
  textBody: string;
  htmlBody: string;
  template: EmailTemplateKind;
}

export interface PreparedEmailRequest {
  preview: EmailPreviewPayload;
  idempotencyKey: string;
  actionPayloadHash: string;
  workflowId: string | null;
  stepId: string | null;
  requiresApproval: true;
  providerMode: EmailProviderMode;
  simulated: boolean;
  preparedAt: string;
}

export interface EmailDeliveryRecord {
  id: string;
  from: string;
  to: string;
  subject: string;
  lastEvent: string;
  idempotencyKey: string | null;
  providerMode: EmailProviderMode;
  simulated: boolean;
  createdAt: string;
}

export interface SentEmailResult {
  delivery: EmailDeliveryRecord;
  idempotencyKey: string;
  idempotencySource: 'EXECUTED' | 'CACHED' | 'RECONCILED';
  approvalId: string;
  providerMode: EmailProviderMode;
  simulated: boolean;
  sentAt: string;
}

export type ResendErrorCode =
  | 'CONFIG_ERROR'
  | 'INVALID_RECIPIENT'
  | 'APPROVAL_REQUIRED'
  | 'APPROVAL_INVALID'
  | 'NOT_FOUND'
  | 'API_ERROR'
  | 'OUTCOME_UNCERTAIN';

export class ResendIntegrationError extends Error {
  public readonly code: ResendErrorCode;
  public readonly statusCode: number;
  public readonly uncertain: boolean;

  constructor(
    code: ResendErrorCode,
    message: string,
    options?: { statusCode?: number; uncertain?: boolean },
  ) {
    super(message);
    this.name = 'ResendIntegrationError';
    this.code = code;
    this.statusCode = options?.statusCode ?? 400;
    this.uncertain = options?.uncertain ?? code === 'OUTCOME_UNCERTAIN';
  }
}

export interface SendEmailInput {
  from: string;
  to: string;
  subject: string;
  textBody: string;
  htmlBody: string;
  idempotencyKey: string;
  workflowId?: string | null;
  stepId?: string | null;
}

export interface ResendEmailAdapter {
  readonly mode: EmailProviderMode;
  sendEmail(input: SendEmailInput): Promise<EmailDeliveryRecord>;
  getEmailStatus(emailId: string): Promise<EmailDeliveryRecord>;
}
