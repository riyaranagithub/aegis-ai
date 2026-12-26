'use client';

import { useEffect, useRef, useState } from 'react';
import {
  AEGIS_REALTIME_EVENTS,
  type RealtimeApprovalEvent,
  type RealtimeAuditLogEvent,
  type RealtimeWorkflowEvent,
} from '@aegis/shared';
import { io, type Socket } from 'socket.io-client';
import { clientConfig } from '@/lib/config';

export type LiveConnectionState = 'OFFLINE' | 'CONNECTING' | 'LIVE' | 'DENIED';

export interface UseWorkflowLiveOptions {
  token: string | null;
  workflowId?: string;
  subscribeMonitoring?: boolean;
  subscribeAudit?: boolean;
  onWorkflowUpdated?: (event: RealtimeWorkflowEvent) => void;
  onAuditCreated?: (event: RealtimeAuditLogEvent) => void;
  onApprovalUpdated?: (event: RealtimeApprovalEvent) => void;
}

/**
 * Authenticated Socket.IO hook backed by persisted PostgreSQL events.
 * Automatically subscribes to authorized rooms and delivers live updates.
 */
export function useWorkflowLive(options: UseWorkflowLiveOptions) {
  const {
    token,
    workflowId,
    subscribeMonitoring = false,
    subscribeAudit = false,
  } = options;

  const [connectionState, setConnectionState] = useState<LiveConnectionState>('OFFLINE');
  const [lastEventAt, setLastEventAt] = useState<string | null>(null);
  const [latestWorkflow, setLatestWorkflow] = useState<RealtimeWorkflowEvent | null>(null);
  const [accessError, setAccessError] = useState<string | null>(null);

  const callbacksRef = useRef(options);
  callbacksRef.current = options;

  useEffect(() => {
    if (!token) {
      setConnectionState('OFFLINE');
      return;
    }

    setConnectionState('CONNECTING');
    setAccessError(null);

    const socket: Socket = io(clientConfig.wsUrl || clientConfig.apiUrl, {
      auth: { token },
      transports: ['websocket', 'polling'],
      reconnection: true,
      reconnectionAttempts: 8,
      reconnectionDelay: 1500,
    });

    socket.on('connect', () => {
      setConnectionState('LIVE');
      setAccessError(null);

      if (workflowId) {
        socket.emit(AEGIS_REALTIME_EVENTS.SUBSCRIBE_WORKFLOW, { workflowId });
      }
      if (subscribeMonitoring) {
        socket.emit(AEGIS_REALTIME_EVENTS.SUBSCRIBE_MONITORING);
      }
      if (subscribeAudit) {
        socket.emit(AEGIS_REALTIME_EVENTS.SUBSCRIBE_AUDIT);
      }
    });

    socket.on('disconnect', () => {
      setConnectionState('OFFLINE');
    });

    socket.on('connect_error', () => {
      setConnectionState('OFFLINE');
    });

    socket.on(AEGIS_REALTIME_EVENTS.ACCESS_DENIED, (payload: { reason?: string }) => {
      setAccessError(payload?.reason ?? 'Socket.IO subscription denied.');
      if (workflowId) {
        setConnectionState('DENIED');
      }
    });

    socket.on(AEGIS_REALTIME_EVENTS.WORKFLOW_UPDATED, (event: RealtimeWorkflowEvent) => {
      setLatestWorkflow(event);
      setLastEventAt(event.emittedAt);
      callbacksRef.current.onWorkflowUpdated?.(event);
    });

    socket.on(AEGIS_REALTIME_EVENTS.AUDIT_LOG_CREATED, (event: RealtimeAuditLogEvent) => {
      setLastEventAt(event.createdAt);
      callbacksRef.current.onAuditCreated?.(event);
    });

    socket.on(AEGIS_REALTIME_EVENTS.APPROVAL_UPDATED, (event: RealtimeApprovalEvent) => {
      setLastEventAt(event.emittedAt);
      callbacksRef.current.onApprovalUpdated?.(event);
    });

    return () => {
      if (workflowId) {
        socket.emit(AEGIS_REALTIME_EVENTS.UNSUBSCRIBE_WORKFLOW, { workflowId });
      }
      socket.disconnect();
    };
  }, [token, workflowId, subscribeMonitoring, subscribeAudit]);

  return {
    connectionState,
    lastEventAt,
    latestWorkflow,
    accessError,
  };
}
