import { randomUUID } from 'node:crypto';
import {
  ResendIntegrationError,
  type EmailDeliveryRecord,
  type EmailProviderMode,
  type ResendEmailAdapter,
  type SendEmailInput,
} from './resend.types';

/**
 * Live Resend REST API adapter using server-only RESEND_API_KEY and Resend's
 * native Idempotency-Key header for provider-level deduplication.
 */
export class ResendLiveAdapter implements ResendEmailAdapter {
  public readonly mode: EmailProviderMode = 'RESEND';
  private readonly apiKey: string;
  private readonly baseUrl: string;
  private readonly timeoutMs: number;

  constructor(params: { apiKey: string; baseUrl?: string; timeoutMs?: number }) {
    if (!params.apiKey.trim()) {
      throw new ResendIntegrationError('CONFIG_ERROR', 'RESEND_API_KEY is required.', {
        statusCode: 500,
      });
    }
    this.apiKey = params.apiKey.trim();
    this.baseUrl = (params.baseUrl ?? 'https://api.resend.com').replace(/\/+$/, '');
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
          Authorization: `Bearer ${this.apiKey}`,
          'Content-Type': 'application/json',
          ...(rest.headers as Record<string, string> | undefined),
        },
      });

      const body = (await res.json().catch(() => ({}))) as Record<string, unknown>;
      if (!res.ok) {
        const message =
          typeof body.message === 'string' ? body.message : `Resend HTTP ${res.status}`;

        if (res.status === 404) {
          throw new ResendIntegrationError('NOT_FOUND', message, { statusCode: 404 });
        }
        if (isMutation && (res.status >= 500 || res.status === 408 || res.status === 429)) {
          throw new ResendIntegrationError(
            'OUTCOME_UNCERTAIN',
            `Uncertain email delivery outcome (${message}). Do not blind-retry.`,
            { statusCode: 502, uncertain: true },
          );
        }
        throw new ResendIntegrationError('API_ERROR', message, {
          statusCode: res.status >= 500 ? 502 : 400,
          uncertain: false,
        });
      }

      return body as T;
    } catch (err) {
      if (err instanceof ResendIntegrationError) throw err;
      const msg = err instanceof Error ? err.message : String(err);
      if (isMutation) {
        throw new ResendIntegrationError(
          'OUTCOME_UNCERTAIN',
          `Network/timeout error sending email via Resend (${msg}). Outcome uncertain.`,
          { statusCode: 504, uncertain: true },
        );
      }
      throw new ResendIntegrationError('API_ERROR', `Resend request failed: ${msg}`, {
        statusCode: 502,
      });
    } finally {
      clearTimeout(timer);
    }
  }

  public async sendEmail(input: SendEmailInput): Promise<EmailDeliveryRecord> {
    const raw = await this.request<{ id?: string }>('/emails', {
      method: 'POST',
      isMutation: true,
      headers: {
        'Idempotency-Key': input.idempotencyKey.slice(0, 256),
      },
      body: JSON.stringify({
        from: input.from,
        to: [input.to],
        subject: input.subject,
        text: input.textBody,
        html: input.htmlBody,
        tags: [
          ...(input.workflowId ? [{ name: 'workflow_id', value: input.workflowId }] : []),
          ...(input.stepId ? [{ name: 'step_id', value: input.stepId }] : []),
        ],
      }),
    });

    const id = String(raw.id ?? '');
    return {
      id,
      from: input.from,
      to: input.to,
      subject: input.subject,
      lastEvent: 'sent',
      idempotencyKey: input.idempotencyKey,
      providerMode: this.mode,
      simulated: false,
      createdAt: new Date().toISOString(),
    };
  }

  public async getEmailStatus(emailId: string): Promise<EmailDeliveryRecord> {
    const raw = await this.request<Record<string, unknown>>(
      `/emails/${encodeURIComponent(emailId)}`,
    );
    const toVal = Array.isArray(raw.to) ? String(raw.to[0] ?? '') : String(raw.to ?? '');
    return {
      id: String(raw.id ?? emailId),
      from: String(raw.from ?? ''),
      to: toVal,
      subject: String(raw.subject ?? ''),
      lastEvent: String(raw.last_event ?? 'unknown'),
      idempotencyKey: null,
      providerMode: this.mode,
      simulated: false,
      createdAt:
        typeof raw.created_at === 'string' ? raw.created_at : new Date().toISOString(),
    };
  }
}

/**
 * Mock Resend email adapter for hackathon demonstrations when RESEND_MODE=mock.
 * Implements preview/send/status/idempotency identically without sending real emails.
 */
export class MockResendAdapter implements ResendEmailAdapter {
  public readonly mode: EmailProviderMode = 'MOCK';
  private readonly deliveriesById = new Map<string, EmailDeliveryRecord>();
  private readonly idByIdempotencyKey = new Map<string, string>();

  public async sendEmail(input: SendEmailInput): Promise<EmailDeliveryRecord> {
    const existingId = this.idByIdempotencyKey.get(input.idempotencyKey);
    if (existingId) {
      const existing = this.deliveriesById.get(existingId);
      if (existing) return { ...existing };
    }

    const record: EmailDeliveryRecord = {
      id: `em_mock_${randomUUID().replace(/-/g, '').slice(0, 14)}`,
      from: input.from,
      to: input.to,
      subject: input.subject,
      lastEvent: 'delivered',
      idempotencyKey: input.idempotencyKey,
      providerMode: 'MOCK',
      simulated: true,
      createdAt: new Date().toISOString(),
    };

    this.deliveriesById.set(record.id, record);
    this.idByIdempotencyKey.set(input.idempotencyKey, record.id);
    return { ...record };
  }

  public async getEmailStatus(emailId: string): Promise<EmailDeliveryRecord> {
    const found = this.deliveriesById.get(emailId);
    if (!found) {
      throw new ResendIntegrationError(
        'NOT_FOUND',
        `Mock email "${emailId}" was not found.`,
        { statusCode: 404 },
      );
    }
    return { ...found };
  }
}
