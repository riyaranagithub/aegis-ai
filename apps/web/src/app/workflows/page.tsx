'use client';

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import {
  BotMessageSquare,
  Database,
  ExternalLink,
  LogIn,
  RefreshCw,
  Search,
  X,
} from 'lucide-react';
import { useAuth } from '@/components/auth/auth-provider';
import { EmptyState, ErrorState, LoadingState } from '@/components/feedback/state-views';
import { AppShell } from '@/components/layout/app-shell';
import { LiveIndicator } from '@/components/monitoring/live-indicator';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { useWorkflowLive } from '@/hooks/use-workflow-live';
import { formatDateTime } from '@/lib/utils';
import { aegisApi } from '@/services/aegis-api';
import type { PersistedWorkflowListItem } from '@/services/audit-api';

function badgeVariant(status: string): 'emerald' | 'amber' | 'rose' | 'cyan' | 'neutral' {
  if (status === 'COMPLETED') return 'emerald';
  if (status === 'WAITING_FOR_APPROVAL' || status === 'AWAITING_APPROVAL') return 'amber';
  if (status === 'FAILED' || status === 'CANCELLED' || status === 'COMPENSATION_FAILED') return 'rose';
  if (status === 'RUNNING' || status === 'EXECUTING' || status === 'RECOVERING') return 'cyan';
  return 'neutral';
}

export default function WorkflowsPage() {
  const { token, loading: authLoading } = useAuth();
  const [workflows, setWorkflows] = useState<PersistedWorkflowListItem[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('ALL');
  const [riskFilter, setRiskFilter] = useState('ALL');

  const loadWorkflows = useCallback(async (activeToken: string) => {
    setLoading(true);
    setError(null);
    try {
      const data = await aegisApi.engine.listWorkflows(activeToken);
      setWorkflows(data);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to fetch workflows from backend.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (token) void loadWorkflows(token);
  }, [token, loadWorkflows]);

  const live = useWorkflowLive({
    token,
    subscribeMonitoring: true,
    onWorkflowUpdated: () => {
      if (token) void loadWorkflows(token);
    },
  });

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return workflows.filter((wf) => {
      const matchesQ =
        !q || wf.title.toLowerCase().includes(q) || wf.traceId.toLowerCase().includes(q);
      const matchesStatus = statusFilter === 'ALL' || wf.status === statusFilter;
      const matchesRisk = riskFilter === 'ALL' || wf.riskLevel === riskFilter;
      return matchesQ && matchesStatus && matchesRisk;
    });
  }, [workflows, search, statusFilter, riskFilter]);

  const hasFilters = search.trim() !== '' || statusFilter !== 'ALL' || riskFilter !== 'ALL';

  return (
    <AppShell
      title="Workflows"
      subtitle="Persisted PostgreSQL workflows with real-time Socket.IO status updates."
      actions={
        <div className="flex items-center gap-2">
          {token && <LiveIndicator state={live.connectionState} lastEventAt={live.lastEventAt} />}
          {token && (
            <Button
              variant="secondary"
              size="sm"
              onClick={() => void loadWorkflows(token)}
              disabled={loading}
            >
              <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
            </Button>
          )}
          <Button asChild size="sm">
            <Link href="/chat">
              <BotMessageSquare className="h-3.5 w-3.5" /> New Task
            </Link>
          </Button>
        </div>
      }
    >
      {authLoading ? (
        <LoadingState label="Checking authentication session..." rows={3} />
      ) : !token ? (
        <EmptyState
          icon={LogIn}
          title="Sign in to view workflows"
          description="Workflow listing requires an authenticated JWT session with the AEGIS backend."
          actionLabel="Go to Sign In"
          onAction={() => {
            window.location.href = '/login';
          }}
        />
      ) : error ? (
        <ErrorState
          title="Unable to load workflows"
          message={error}
          onRetry={() => void loadWorkflows(token)}
        />
      ) : loading && workflows.length === 0 ? (
        <LoadingState label="Loading workflows from PostgreSQL..." rows={4} />
      ) : (
        <Card>
          <CardHeader>
            <div className="flex flex-col gap-3 md:flex-row md:items-center md:justify-between">
              <div className="relative w-full md:max-w-sm">
                <Search className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-slate-500" />
                <Input
                  id="workflow-search"
                  name="workflowSearch"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Search workflow title or trace ID..."
                  className="pl-9"
                />
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <select
                  id="workflow-status-filter"
                  name="statusFilter"
                  value={statusFilter}
                  onChange={(e) => setStatusFilter(e.target.value)}
                  className="h-9 rounded-lg border border-slate-700/80 bg-[#090e1c] px-3 text-xs text-slate-200 focus:border-blue-500 focus:outline-none"
                >
                  <option value="ALL">All Statuses</option>
                  <option value="READY">READY</option>
                  <option value="RUNNING">RUNNING</option>
                  <option value="WAITING_FOR_APPROVAL">WAITING_FOR_APPROVAL</option>
                  <option value="PAUSED">PAUSED</option>
                  <option value="COMPLETED">COMPLETED</option>
                  <option value="FAILED">FAILED</option>
                  <option value="RECOVERING">RECOVERING</option>
                  <option value="CANCELLED">CANCELLED</option>
                </select>
                <select
                  id="workflow-risk-filter"
                  name="riskFilter"
                  value={riskFilter}
                  onChange={(e) => setRiskFilter(e.target.value)}
                  className="h-9 rounded-lg border border-slate-700/80 bg-[#090e1c] px-3 text-xs text-slate-200 focus:border-blue-500 focus:outline-none"
                >
                  <option value="ALL">All Risk Levels</option>
                  <option value="LOW">LOW</option>
                  <option value="MEDIUM">MEDIUM</option>
                  <option value="HIGH">HIGH</option>
                  <option value="CRITICAL">CRITICAL</option>
                </select>
                {hasFilters && (
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={() => {
                      setSearch('');
                      setStatusFilter('ALL');
                      setRiskFilter('ALL');
                    }}
                  >
                    <X className="h-3.5 w-3.5" /> Clear
                  </Button>
                )}
              </div>
            </div>
          </CardHeader>
          <CardContent className="overflow-x-auto">
            {filtered.length === 0 ? (
              <EmptyState
                icon={Database}
                title="No workflows found"
                description="Generate a plan in AI Agent Chat and create your first persisted workflow."
                actionLabel="Open AI Agent Chat"
                onAction={() => {
                  window.location.href = '/chat';
                }}
              />
            ) : (
              <table className="w-full min-w-[760px] text-left text-xs">
                <thead>
                  <tr className="border-b border-slate-800/80 text-slate-500">
                    <th className="pb-3 font-medium">Workflow</th>
                    <th className="pb-3 font-medium">Status</th>
                    <th className="pb-3 font-medium">Risk</th>
                    <th className="pb-3 font-medium">Progress</th>
                    <th className="pb-3 font-medium">Pending Gates</th>
                    <th className="pb-3 font-medium">Updated</th>
                    <th className="pb-3 text-right font-medium">Monitor</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800/60">
                  {filtered.map((wf) => (
                    <tr key={wf.id} className="hover:bg-slate-800/25">
                      <td className="py-3.5 pr-3">
                        <p className="font-medium text-slate-100">{wf.title}</p>
                        <p className="mt-0.5 font-mono text-[10px] text-slate-500">{wf.traceId}</p>
                      </td>
                      <td className="py-3.5 pr-3">
                        <Badge variant={badgeVariant(wf.status)} className="font-mono text-[10px]">
                          {wf.status}
                        </Badge>
                      </td>
                      <td className="py-3.5 pr-3 font-mono text-[11px] text-slate-300">
                        {wf.riskLevel} ({wf.maxRiskScore})
                      </td>
                      <td className="py-3.5 pr-3 font-mono text-slate-400">
                        {wf.steps.filter((s) => s.status === 'COMPLETED').length}/{wf.steps.length}
                      </td>
                      <td className="py-3.5 pr-3 font-mono text-amber-300">
                        {wf.approvals.filter((a) => a.status === 'PENDING').length}
                      </td>
                      <td className="py-3.5 pr-3 text-slate-400">{formatDateTime(wf.updatedAt)}</td>
                      <td className="py-3.5 text-right">
                        <Button asChild variant="ghost" size="sm">
                          <Link href={`/workflows/${wf.id}`}>
                            Open <ExternalLink className="h-3.5 w-3.5" />
                          </Link>
                        </Button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </CardContent>
        </Card>
      )}
    </AppShell>
  );
}
