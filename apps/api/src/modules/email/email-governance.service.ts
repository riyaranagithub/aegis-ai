import { createHash, randomUUID } from 'node:crypto';
import { appendAuditLog, idempotencyStore, prisma } from '@aegis/db';
import { z } from 'zod';
import { env, getResendApiKey } from '../../config/env';
import { emitWorkflowSnapshot } from '../../realtime/socket-server';
import { MockResendAdapter, ResendLiveAdapter } from './resend.client';
import {
  ResendIntegrationError,
  type EmailDeliveryRecord,
  type EmailPreviewPayload,
  type EmailTemplateKind,
  type PreparedEmailRequest,
  type ResendEmailAdapter,
  type SentEmailResult,
} from './resend.types';

export interface EmailActor {
  userId: string;
  email?: string;
  role: string;
}

const strictEmailSchema = z
  .string()
  .trim()
  .min(5)
  .max(254)
  .email()
  .refine((v) => !/[\r\n]/.test(v), 'Email header injection characters are forbidden.');

function escapeHtml(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

function maskEmail(email: string): string {
  return email.replace(/^(.)[^@]*(@.*)$/, '$1***$2');
}

function sanitizeHeader(value: string): string {
  return value.replace(/[\r\n]+/g, ' ').trim();
}

function stableHash(value: unknown): string {
  return `sha256:${createHash('sha256').update(JSON.stringify(value)).digest('hex')}`;
}

function createConfiguredAdapter(): ResendEmailAdapter {
  if (env.resendMode === 'live') {
    const apiKey = getResendApiKey();
    if (!apiKey) {
      throw new ResendIntegrationError(
        'CONFIG_ERROR',
        'RESEND_MODE=live requires RESEND_API_KEY to be configured.',
        { statusCode: 500 },
      );
    }
    return new ResendLiveAdapter({
      apiKey,
      baseUrl: env.resendBaseUrl,
      timeoutMs: env.resendTimeoutMs,
    });
  }
  return new MockResendAdapter();
}

function buildEmailContent(params: {
  template: EmailTemplateKind;
  subject?: string;
  message?: string;
  variables?: Record<string, string | number>;
}): { subject: string; textBody: string; htmlBody: string } {
  const vars = params.variables ?? {};
  const orderId = String(vars.orderId ?? 'N/A');
  const amountInr = vars.amountInr !== undefined ? `₹${Number(vars.amountInr).toFixed(2)}` : 'N/A';
  const refundId = String(vars.refundId ?? 'pending');
  const customerName = String(vars.customerName ?? 'Customer');
  const workflowTitle = String(vars.workflowTitle ?? 'Workflow');
  const statusLabel = String(vars.status ?? 'UPDATED');

  let subject = params.subject ? sanitizeHeader(params.subject) : '';
  let textBody = params.message?.trim() ?? '';

  if (params.template === 'refund_confirmation') {
    subject = subject || `Refund Confirmation for Order ${sanitizeHeader(orderId)}`;
    textBody =
      textBody ||
      `Hello ${customerName},\n\nYour refund of ${amountInr} for order ${orderId} has been processed.\nRefund Reference: ${refundId}\n\nThank you,\nAEGIS AI`;
  } else if (params.template === 'workflow_update') {
    subject = subject || `Workflow Update: ${sanitizeHeader(workflowTitle)}`;
    textBody =
      textBody ||
      `Hello ${customerName},\n\nThe workflow "${workflowTitle}" is now in status: ${statusLabel}.\n\nRegards,\nAEGIS AI`;
  } else if (params.template === 'correction_notice') {
    subject = subject || `Correction Notice regarding Order ${sanitizeHeader(orderId)}`;
    textBody =
      textBody ||
      `Hello ${customerName},\n\nWe are sending a correction notice regarding our previous message for order ${orderId}.\n${vars.correctionNote ? `\nDetails: ${vars.correctionNote}\n` : ''}\nApologies for any inconvenience,\nAEGIS AI`;
  } else {
    subject = subject || 'Message from AEGIS AI';
    textBody = textBody || 'Hello,\n\nThis is a governed notification from AEGIS AI.';
  }

  const safeHtmlParagraphs = textBody
    .split(/\n{2,}/)
    .map((p) => `<p style="margin:0 0 12px;line-height:1.5;">${escapeHtml(p).replace(/\n/g, '<br/>')}</p>`)
    .join('');

  const htmlBody = `<!doctype html><html><body style="font-family:Inter,Arial,sans-serif;background:#090e1c;color:#e2e8f0;padding:24px;"><div style="max-width:560px;margin:0 auto;background:#0f172a;border:1px solid #1e293b;border-radius:10px;padding:24px;"><h2 style="margin:0 0 16px;color:#38bdf8;font-size:18px;">${escapeHtml(subject)}</h2>${safeHtmlParagraphs}<hr style="border:none;border-top:1px solid #1e293b;margin:20px 0;"/><p style="margin:0;font-size:11px;color:#64748b;">Sent through AEGIS AI Governed Email Pipeline</p></div></body></html>`;

  return { subject, textBody, htmlBody };
}

/**
 * Backend governance gate for all Resend & Mock email operations.
 * The AI/LLM MUST NEVER send emails directly — every send requires:
 *   1. Validated recipient + sanitized preview prepared ahead of time.
 *   2. Independent PostgreSQL Approval verification (APPROVED, unexpired, sendEmail).
 *   3. Persistent PostgreSQL idempotency + Resend Idempotency-Key header.
 *   4. Append-only redacted audit logs & stored external delivery reference.
 */
export class EmailGovernanceService {
  private readonly adapter: ResendEmailAdapter;

  constructor(adapter: ResendEmailAdapter = createConfiguredAdapter()) {
    this.adapter = adapter;
  }

  public getStatus() {
    return {
      providerMode: this.adapter.mode,
      simulated: this.adapter.mode === 'MOCK',
      liveCredentialsConfigured: env.resendApiKeyConfigured,
      defaultFromEmail: env.resendFromEmail,
    };
  }

  /**
   * Validates recipient, builds subject/message + HTML preview, computes SHA-256
   * payload hash, and performs ZERO external sends.
   */
  public async prepareEmail(params: {
    to: string;
    template?: EmailTemplateKind;
    subject?: string;
    message?: string;
    variables?: Record<string, string | number>;
    from?: string;
    workflowId?: string | null;
    stepId?: string | null;
    idempotencyKey?: string;
    actor: EmailActor;
  }): Promise<PreparedEmailRequest> {
    const parsedRecipient = strictEmailSchema.safeParse(params.to);
    if (!parsedRecipient.success) {
      throw new ResendIntegrationError(
        'INVALID_RECIPIENT',
        `Invalid recipient email address: ${parsedRecipient.error.issues[0]?.message ?? 'bad format'}.`,
        { statusCode: 400 },
      );
    }

    const to = parsedRecipient.data;
    const from = sanitizeHeader(params.from ?? env.resendFromEmail);
    const template: EmailTemplateKind = params.template ?? 'custom';
    const content = buildEmailContent({
      template,
      subject: params.subject,
      message: params.message,
      variables: params.variables,
    });

    const preview: EmailPreviewPayload = {
      from,
      to,
      recipientMasked: maskEmail(to),
      subject: content.subject,
      textBody: content.textBody,
      htmlBody: content.htmlBody,
      template,
    };

    const idempotencyKey =
      params.idempotencyKey?.trim() ||
      `email:${params.workflowId ?? 'standalone'}:${createHash('sha256').update(`${to}:${content.subject}`).digest('hex').slice(0, 12)}:${randomUUID().slice(0, 8)}`;

    const actionPayloadHash = stableHash({
      from,
      to,
      subject: content.subject,
      textBody: content.textBody,
      workflowId: params.workflowId ?? null,
      stepId: params.stepId ?? null,
      idempotencyKey,
    });

    const prepared: PreparedEmailRequest = {
      preview,
      idempotencyKey,
      actionPayloadHash,
      workflowId: params.workflowId ?? null,
      stepId: params.stepId ?? null,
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
      action: 'email.prepared',
      resourceType: 'email',
      resourceId: idempotencyKey,
      details: {
        recipientMasked: preview.recipientMasked,
        subject: preview.subject,
        template,
        idempotencyKey,
        actionPayloadHash,
        requiresApproval: true,
        providerMode: this.adapter.mode,
      },
    });

    return prepared;
  }

  /**
   * Sends an email strictly AFTER independently verifying PostgreSQL Approval
   * and guarding against duplicate sends with persistent PostgreSQL idempotency.
   */
  public async sendApprovedEmail(params: {
    approvalId: string;
    to: string;
    subject: string;
    textBody: string;
    htmlBody?: string;
    from?: string;
    idempotencyKey: string;
    workflowId?: string | null;
    stepId?: string | null;
    actor: EmailActor;
  }): Promise<SentEmailResult> {
    if (!params.approvalId?.trim()) {
      throw new ResendIntegrationError(
        'APPROVAL_REQUIRED',
        'Explicit human approvalId is required before sending any external email.',
        { statusCode: 403 },
      );
    }

    const parsedRecipient = strictEmailSchema.safeParse(params.to);
    if (!parsedRecipient.success) {
      throw new ResendIntegrationError('INVALID_RECIPIENT', 'Invalid recipient email address.', {
        statusCode: 400,
      });
    }

    // 1. Independently verify PostgreSQL Approval (never trust AI/LLM or frontend!)
    const approval = await prisma.approval.findUnique({ where: { id: params.approvalId } });
    if (!approval) {
      throw new ResendIntegrationError(
        'APPROVAL_INVALID',
        `Approval "${params.approvalId}" was not found in PostgreSQL.`,
        { statusCode: 403 },
      );
    }
    if (approval.status !== 'APPROVED') {
      throw new ResendIntegrationError(
        'APPROVAL_INVALID',
        `Approval "${params.approvalId}" is "${approval.status}", not "APPROVED".`,
        { statusCode: 403 },
      );
    }
    if (approval.expiresAt.getTime() <= Date.now()) {
      throw new ResendIntegrationError(
        'APPROVAL_INVALID',
        `Approval "${params.approvalId}" has expired and cannot authorize email delivery.`,
        { statusCode: 403 },
      );
    }
    if (params.workflowId && approval.workflowId !== params.workflowId) {
      throw new ResendIntegrationError(
        'APPROVAL_INVALID',
        'Approval does not belong to the requested workflow.',
        { statusCode: 403 },
      );
    }
    if (params.stepId && approval.stepId && approval.stepId !== params.stepId) {
      throw new ResendIntegrationError(
        'APPROVAL_INVALID',
        'Approval does not belong to the requested workflow step.',
        { statusCode: 403 },
      );
    }
    if (approval.toolName !== 'sendEmail') {
      throw new ResendIntegrationError(
        'APPROVAL_INVALID',
        `Approval tool "${approval.toolName}" is not valid for sendEmail.`,
        { statusCode: 403 },
      );
    }
    if (
      env.blockSelfApproval &&
      approval.decidedById &&
      approval.decidedById === approval.requestedById
    ) {
      throw new ResendIntegrationError(
        'APPROVAL_INVALID',
        'Separation of duties violation: requester cannot approve their own email send.',
        { statusCode: 403 },
      );
    }

    const to = parsedRecipient.data;
    const from = sanitizeHeader(params.from ?? env.resendFromEmail);
    const subject = sanitizeHeader(params.subject);
    const htmlBody =
      params.htmlBody ??
      buildEmailContent({ template: 'custom', subject, message: params.textBody }).htmlBody;

    await appendAuditLog({
      workflowId: approval.workflowId,
      actorId: params.actor.userId,
      actorType: 'USER',
      actorLabel: params.actor.email ?? params.actor.userId,
      action: 'email.approval_verified',
      resourceType: 'approval',
      resourceId: approval.id,
      details: {
        approvalId: approval.id,
        recipientMasked: maskEmail(to),
        decidedById: approval.decidedById,
        providerMode: this.adapter.mode,
      },
    });

    // 2. Persistent PostgreSQL idempotency + Resend Idempotency-Key header
    const guarded = await idempotencyStore.executeWithReconciliation<{
      delivery: EmailDeliveryRecord;
    }>({
      idempotencyKey: params.idempotencyKey,
      scope: 'email.send',
      operationName: 'sendEmail',
      payload: { from, to, subject, textBody: params.textBody },
      workerId: params.actor.userId,
      workflowId: approval.workflowId,
      stepId: approval.stepId,
      execute: async () => {
        await appendAuditLog({
          workflowId: approval.workflowId,
          actorId: params.actor.userId,
          actorType: 'USER',
          actorLabel: params.actor.email ?? params.actor.userId,
          action: 'email.send_started',
          resourceType: 'email',
          resourceId: params.idempotencyKey,
          details: {
            recipientMasked: maskEmail(to),
            subject,
            idempotencyKey: params.idempotencyKey,
            approvalId: approval.id,
            providerMode: this.adapter.mode,
          },
        });

        try {
          const delivery = await this.adapter.sendEmail({
            from,
            to,
            subject,
            textBody: params.textBody,
            htmlBody,
            idempotencyKey: params.idempotencyKey,
            workflowId: approval.workflowId,
            stepId: approval.stepId,
          });
          return { externalRefId: delivery.id, output: { delivery } };
        } catch (err) {
          await appendAuditLog({
            workflowId: approval.workflowId,
            actorId: params.actor.userId,
            actorType: 'SYSTEM',
            actorLabel: 'email-governance',
            action: 'email.send_failed',
            resourceType: 'email',
            resourceId: params.idempotencyKey,
            details: {
              recipientMasked: maskEmail(to),
              error: err instanceof Error ? err.message : String(err),
              uncertain: err instanceof ResendIntegrationError ? err.uncertain : true,
              providerMode: this.adapter.mode,
            },
          });
          throw err;
        }
      },
    });

    await appendAuditLog({
      workflowId: approval.workflowId,
      actorId: params.actor.userId,
      actorType: 'SYSTEM',
      actorLabel: 'email-governance',
      action: 'email.send_succeeded',
      resourceType: 'email',
      resourceId: guarded.output.delivery.id,
      details: {
        emailId: guarded.output.delivery.id,
        recipientMasked: maskEmail(guarded.output.delivery.to),
        subject: guarded.output.delivery.subject,
        lastEvent: guarded.output.delivery.lastEvent,
        idempotencyKey: params.idempotencyKey,
        idempotencySource: guarded.source,
        approvalId: approval.id,
        providerMode: this.adapter.mode,
      },
    });

    await emitWorkflowSnapshot(approval.workflowId, 'email.sent');

    return {
      delivery: guarded.output.delivery,
      idempotencyKey: params.idempotencyKey,
      idempotencySource: guarded.source,
      approvalId: approval.id,
      providerMode: this.adapter.mode,
      simulated: this.adapter.mode === 'MOCK',
      sentAt: new Date().toISOString(),
    };
  }

  public async getDeliveryStatus(params: {
    emailId: string;
    actor: EmailActor;
    workflowId?: string | null;
  }): Promise<EmailDeliveryRecord> {
    const status = await this.adapter.getEmailStatus(params.emailId);
    await appendAuditLog({
      workflowId: params.workflowId ?? null,
      actorId: params.actor.userId,
      actorType: 'USER',
      actorLabel: params.actor.email ?? params.actor.userId,
      action: 'email.status_checked',
      resourceType: 'email',
      resourceId: status.id,
      details: {
        emailId: status.id,
        lastEvent: status.lastEvent,
        providerMode: this.adapter.mode,
      },
    });
    return status;
  }
}

export const emailGovernanceService = new EmailGovernanceService();
