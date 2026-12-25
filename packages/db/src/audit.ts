import { createHash } from 'node:crypto';
import type { ActorType, AuditLog, Prisma } from '@prisma/client';
import { prisma } from './client';

export const GENESIS_AUDIT_HASH =
  'sha256:0000000000000000000000000000000000000000000000000000000000000000';

const SENSITIVE_KEY_PATTERN =
  /password|passwd|pwd|secret|token|authorization|auth[-_]?code|api[-_]?key|private[-_]?key|encryption[-_]?key|client[-_]?secret|webhook[-_]?secret|cookie|session[-_]?id|credential|card|cvv|cvc|pan|ssn|pin|otp|upi[-_]?pin|bank[-_]?account|account[-_]?number|routing[-_]?number|iban|ifsc|razorpay|stripe|signature|payment[-_]?method/i;

const SENSITIVE_STRING_PATTERNS: RegExp[] = [
  /Bearer\s+[A-Za-z0-9\-._~+/]+=*/gi,
  /\bAIza[0-9A-Za-z\-_]{20,}\b/g,
  /\b(?:sk|pk|rk)_(?:live|test)_[0-9A-Za-z]{16,}\b/g,
  /\brzp_(?:live|test)_[0-9A-Za-z]{10,}\b/g,
  /\bre_[0-9A-Za-z_]{16,}\b/g,
  /\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\b/g,
  /\b(?:\d[ -]*?){13,19}\b/g,
];

function sanitizeString(value: string): string {
  let sanitized = value;
  for (const pattern of SENSITIVE_STRING_PATTERNS) {
    sanitized = sanitized.replace(pattern, '[REDACTED]');
  }
  return sanitized;
}

/**
 * Recursively strips passwords, API keys, tokens, and payment credentials
 * from both object keys and free-form string values before persisting or emitting.
 */
export function redactAuditData(value: unknown, depth = 0): unknown {
  if (depth > 8 || value === null || value === undefined) return value;
  if (typeof value === 'string') return sanitizeString(value);
  if (Array.isArray(value)) return value.map((item) => redactAuditData(item, depth + 1));
  if (typeof value === 'object') {
    if (value instanceof Date) return value.toISOString();
    const out: Record<string, unknown> = {};
    for (const [key, val] of Object.entries(value as Record<string, unknown>)) {
      out[key] = SENSITIVE_KEY_PATTERN.test(key) ? '[REDACTED]' : redactAuditData(val, depth + 1);
    }
    return out;
  }
  return value;
}

export type AuditLogListener = (record: AuditLog) => void;
const auditListeners = new Set<AuditLogListener>();

/**
 * Registers a post-commit listener invoked strictly AFTER an AuditLog row
 * is persisted to PostgreSQL (used by Socket.IO to stream durable events).
 */
export function registerAuditLogListener(listener: AuditLogListener): () => void {
  auditListeners.add(listener);
  return () => {
    auditListeners.delete(listener);
  };
}

function notifyAuditListeners(record: AuditLog) {
  for (const listener of auditListeners) {
    try {
      listener(record);
    } catch {
      // Never fail database auditing because a realtime listener threw.
    }
  }
}

function stableStringify(value: unknown): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(stableStringify).join(',')}]`;
  const entries = Object.entries(value as Record<string, unknown>).sort(([a], [b]) =>
    a.localeCompare(b),
  );
  return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${stableStringify(v)}`).join(',')}}`;
}

export function computeAuditEventHash(payload: {
  prevHash: string;
  workflowId: string | null;
  actorId: string | null;
  actorType: ActorType;
  actorLabel: string;
  action: string;
  resourceType: string;
  resourceId: string;
  details: unknown;
  createdAtIso: string;
}): string {
  const digest = createHash('sha256').update(stableStringify(payload)).digest('hex');
  return `sha256:${digest}`;
}

/**
 * Append-only helper that chains every new AuditLog record to the previous
 * record's SHA-256 hash, redacts sensitive credentials, persists to PostgreSQL,
 * and then notifies registered post-commit real-time listeners.
 */
export async function appendAuditLog(params: {
  workflowId?: string | null;
  actorId?: string | null;
  actorType: ActorType;
  actorLabel: string;
  action: string;
  resourceType: string;
  resourceId: string;
  traceId?: string | null;
  details?: Record<string, unknown>;
  ipAddress?: string | null;
}) {
  const latest = await prisma.auditLog.findFirst({
    orderBy: { createdAt: 'desc' },
    select: { eventHash: true },
  });

  const prevHash = latest?.eventHash ?? GENESIS_AUDIT_HASH;
  const createdAt = new Date();
  const safeDetails = redactAuditData(params.details ?? {}) as Prisma.InputJsonValue;

  const eventHash = computeAuditEventHash({
    prevHash,
    workflowId: params.workflowId ?? null,
    actorId: params.actorId ?? null,
    actorType: params.actorType,
    actorLabel: params.actorLabel,
    action: params.action,
    resourceType: params.resourceType,
    resourceId: params.resourceId,
    details: safeDetails,
    createdAtIso: createdAt.toISOString(),
  });

  const isUuidValue = (v?: string | null) =>
    typeof v === 'string' &&
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v);

  const safeWorkflowId = isUuidValue(params.workflowId) ? params.workflowId! : null;
  const safeActorId = isUuidValue(params.actorId) ? params.actorId! : null;

  const saved = await prisma.auditLog.create({
    data: {
      workflowId: safeWorkflowId,
      actorId: safeActorId,
      actorType: params.actorType,
      actorLabel: sanitizeString(params.actorLabel),
      action: params.action,
      resourceType: params.resourceType,
      resourceId: params.resourceId,
      traceId: params.traceId ?? null,
      details: safeDetails,
      prevHash,
      eventHash,
      ipAddress: params.ipAddress ?? null,
      createdAt,
    },
  });

  notifyAuditListeners(saved);
  return saved;
}

/**
 * Recomputes the full SHA-256 audit chain in chronological order to detect
 * tampered or deleted records.
 */
export async function verifyAuditChain(): Promise<{
  valid: boolean;
  checkedCount: number;
  brokenLogId: string | null;
}> {
  const rows = await prisma.auditLog.findMany({
    orderBy: { createdAt: 'asc' },
  });

  let expectedPrev = GENESIS_AUDIT_HASH;
  for (const row of rows) {
    if (row.prevHash !== expectedPrev) {
      return { valid: false, checkedCount: rows.length, brokenLogId: row.id };
    }
    const recomputed = computeAuditEventHash({
      prevHash: row.prevHash,
      workflowId: row.workflowId,
      actorId: row.actorId,
      actorType: row.actorType,
      actorLabel: row.actorLabel,
      action: row.action,
      resourceType: row.resourceType,
      resourceId: row.resourceId,
      details: row.details,
      createdAtIso: row.createdAt.toISOString(),
    });
    if (recomputed !== row.eventHash) {
      return { valid: false, checkedCount: rows.length, brokenLogId: row.id };
    }
    expectedPrev = row.eventHash;
  }

  return { valid: true, checkedCount: rows.length, brokenLogId: null };
}
