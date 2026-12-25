'use client';

import { useEffect, useState } from 'react';
import { API_PREFIX, type ApiResponse, type HealthResponse } from '@aegis/shared';
import { clientConfig } from '@/lib/config';

type ConnectionState = 'checking' | 'connected' | 'unreachable';

export function ApiStatusCard() {
  const [state, setState] = useState<ConnectionState>('checking');
  const [health, setHealth] = useState<HealthResponse | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const checkHealth = async () => {
    setState('checking');
    setErrorMsg(null);
    try {
      const response = await fetch(`${clientConfig.apiUrl}${API_PREFIX}/health`, {
        cache: 'no-store',
      });
      if (!response.ok) {
        throw new Error(`HTTP ${response.status}`);
      }
      const payload = (await response.json()) as ApiResponse<HealthResponse>;
      if (payload.data) {
        setHealth(payload.data);
        setState('connected');
      } else {
        throw new Error(payload.error?.message ?? 'Empty response payload');
      }
    } catch (err) {
      setHealth(null);
      setState('unreachable');
      setErrorMsg(err instanceof Error ? err.message : 'Unable to reach API');
    }
  };

  useEffect(() => {
    void checkHealth();
  }, []);

  const badgeStyles: Record<ConnectionState, string> = {
    checking: 'bg-amber-500/15 text-amber-300 border-amber-500/30',
    connected: 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30',
    unreachable: 'bg-rose-500/15 text-rose-300 border-rose-500/30',
  };

  return (
    <div className="rounded-xl border border-slate-800 bg-slate-900/70 p-6">
      <div className="flex items-center justify-between gap-4">
        <div>
          <h2 className="text-sm font-medium text-slate-300">Backend API Connectivity</h2>
          <p className="mt-1 font-mono text-xs text-slate-500">
            {clientConfig.apiUrl}
            {API_PREFIX}/health
          </p>
        </div>
        <span
          className={`inline-flex items-center rounded-full border px-3 py-1 text-xs font-medium ${badgeStyles[state]}`}
        >
          {state === 'checking' && 'Checking...'}
          {state === 'connected' && 'Connected'}
          {state === 'unreachable' && 'Unreachable'}
        </span>
      </div>

      {state === 'connected' && health && (
        <dl className="mt-4 grid grid-cols-2 gap-3 text-xs sm:grid-cols-4">
          <div className="rounded-lg bg-slate-950/60 p-3">
            <dt className="text-slate-500">Service</dt>
            <dd className="mt-1 font-mono text-slate-200">{health.service}</dd>
          </div>
          <div className="rounded-lg bg-slate-950/60 p-3">
            <dt className="text-slate-500">Version</dt>
            <dd className="mt-1 font-mono text-slate-200">{health.version}</dd>
          </div>
          <div className="rounded-lg bg-slate-950/60 p-3">
            <dt className="text-slate-500">Environment</dt>
            <dd className="mt-1 font-mono text-slate-200">{health.environment}</dd>
          </div>
          <div className="rounded-lg bg-slate-950/60 p-3">
            <dt className="text-slate-500">Uptime</dt>
            <dd className="mt-1 font-mono text-slate-200">{health.uptimeSeconds}s</dd>
          </div>
        </dl>
      )}

      {state === 'unreachable' && (
        <p className="mt-4 text-xs text-rose-300">
          Could not reach the backend API ({errorMsg}). Start it with{' '}
          <code className="rounded bg-slate-800 px-1.5 py-0.5">npm run dev:api</code>.
        </p>
      )}

      <div className="mt-4">
        <button
          type="button"
          onClick={() => void checkHealth()}
          className="rounded-lg border border-sky-500/40 bg-sky-500/10 px-3 py-1.5 text-xs font-medium text-sky-300 transition hover:bg-sky-500/20"
        >
          Recheck Connection
        </button>
      </div>
    </div>
  );
}
