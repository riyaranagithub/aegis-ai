import { randomUUID } from 'node:crypto';
import { db } from '../db';
import type { AuditEventRecord } from '../db/types';
import { hashCanonicalJson } from '../utils/crypto';
import { redactSecrets } from '../utils/redact';

const GENESIS_HASH = 'sha256:0000000000000000000000000000000000000000000000000000000000000000';

export class AuditService {
  public append(params: {
    workflowId: string | null;
    actorType: 'USER' | 'AGENT' | 'SYSTEM';
    actorId: string;
    action: string;
    resourceType: string;
    resourceId: string;
    details?: Record<string, unknown>;
  }): AuditEventRecord {
    const prevHash = db.memory.auditEvents[0]?.eventHash ?? GENESIS_HASH;
    const redactedDetails = (redactSecrets(params.details ?? {}) ?? {}) as Record<string, unknown>;
    const createdAt = new Date().toISOString();
    const id = `aud_${randomUUID().replace(/-/g, '').slice(0, 12)}`;

    const eventHash = hashCanonicalJson({
      id,
      prevHash,
      workflowId: params.workflowId,
      actorType: params.actorType,
      actorId: params.actorId,
      action: params.action,
      resourceType: params.resourceType,
      resourceId: params.resourceId,
      details: redactedDetails,
      createdAt,
    });

    const record: AuditEventRecord = {
      id,
      workflowId: params.workflowId,
      actorType: params.actorType,
      actorId: params.actorId,
      action: params.action,
      resourceType: params.resourceType,
      resourceId: params.resourceId,
      details: redactedDetails,
      prevHash,
      eventHash,
      createdAt,
    };

    // Stored newest-first for fast API pagination; chain walks oldest->newest for verification.
    db.memory.auditEvents.unshift(record);
    return record;
  }

  public list(workflowId?: string): AuditEventRecord[] {
    if (!workflowId) return [...db.memory.auditEvents];
    return db.memory.auditEvents.filter((event) => event.workflowId === workflowId);
  }

  public verifyIntegrity(): {
    valid: boolean;
    checkedCount: number;
    brokenEventId: string | null;
  } {
    const chronological = [...db.memory.auditEvents].reverse();
    let expectedPrev = GENESIS_HASH;

    for (const event of chronological) {
      if (event.prevHash !== expectedPrev) {
        return { valid: false, checkedCount: chronological.length, brokenEventId: event.id };
      }
      const recomputed = hashCanonicalJson({
        id: event.id,
        prevHash: event.prevHash,
        workflowId: event.workflowId,
        actorType: event.actorType,
        actorId: event.actorId,
        action: event.action,
        resourceType: event.resourceType,
        resourceId: event.resourceId,
        details: event.details,
        createdAt: event.createdAt,
      });
      if (recomputed !== event.eventHash) {
        return { valid: false, checkedCount: chronological.length, brokenEventId: event.id };
      }
      expectedPrev = event.eventHash;
    }

    return { valid: true, checkedCount: chronological.length, brokenEventId: null };
  }
}

export const auditService = new AuditService();
