'use client';

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import type { RealtimeAuditLogEvent } from '@aegis/shared';
import {
  Activity,
  ArrowUpRight,
  BotMessageSquare,
  CheckCircle2,
  Clock,
  Layers,
  LogIn,
  RefreshCw,
  ShieldCheck,
  XCircle,
} from 'lucide-react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { useAuth } from '@/components/auth/auth-provider';
import { EmptyState, ErrorState, LoadingState } from '@/components/feedback/state-views';
import { AppShell } from '@/components/layout/app-shell';
import { LiveIndicator } from '@/components/monitoring/live-indicator';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { useWorkflowLive } from '@/hooks/use-workflow-live';
import { formatRelativeTime } from '@/lib/utils';
import { aegisApi } from '@/services/aegis-api';
import type { LiveWorkflowSummary, PersistedWorkflowListItem } from '@/services/audit-api';

function statusBadge(status: string): 'emerald' | 'amber' | 'rose' | 'cyan' | 'neutral' {
  if (status === 'COMPLETED') return 'emerald';
  if (status === 'WAITING_FOR_APPROVAL' || status === 'AWAITING_APPROVAL') return 'amber';
  if (status === 'FAILED' || status === 'CANCELLED' || status === 'COMPENSATION_FAILED') return 'rose';
  if (status === 'RUNNING' || status === 'EXECUTING' || status === 'RECOVERING') return 'cyan';
  return 'neutral';
}

export default function DashboardPage() {
  const { token, user, loading: authLoading } = useAuth();
  const [summary, setSummary] = useState<LiveWorkflowSummary | null>(null);
  const [workflows, setWorkflows] = useState<PersistedWorkflowListItem[]>([]);
  const [recentAudit, setRecentAudit] = useState<RealtimeAuditLogEvent[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const canViewAudit = user?.role === 'ADMIN' || user?.role === 'AUDITOR';

  const loadDashboard = useCallback(
    async (activeToken: string) => {
      setLoading(true);
      setError(null);
      try {
        const [sum, wfs] = await Promise.all([
          aegisApi.monitoring.liveSummary(activeToken),
          aegisApi.engine.listWorkflows(activeToken),
        ]);
        setSummary(sum);
        setWorkflows(wfs);

        if (canViewAudit) {
          const aud = await aegisApi.audit.list(activeToken, 8);
          setRecentAudit(aud.data);
        } else {
          setRecentAudit([]);
        }
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Unable to load dashboard from backend API.');
      } finally {
        setLoading(false);
      }
    },
    [canViewAudit],
  );

  useEffect(() => {
    if (token) void loadDashboard(token);
  }, [token, loadDashboard]);

  const live = useWorkflowLive({
    token,
    subscribeMonitoring: true,
    subscribeAudit: canViewAudit,
    onWorkflowUpdated: () => {
      if (token) void loadDashboard(token);
    },
    onApprovalUpdated: () => {
      if (token) void loadDashboard(token);
    },
    onAuditCreated: (ev) => {
      setRecentAudit((prev) => (prev.some((a) => a.id === ev.id) ? prev : [ev, ...prev].slice(0, 8)));
    },
  });

  const riskDistribution = useMemo(
    () => [
      { name: 'LOW', count: workflows.filter((w) => w.riskLevel === 'LOW').length, color: '#34d399' },
      { name: 'MEDIUM', count: workflows.filter((w) => w.riskLevel === 'MEDIUM').length, color: '#fbbf24' },
      { name: 'HIGH', count: workflows.filter((w) => w.riskLevel === 'HIGH').length, color: '#fb923c' },
      { name: 'CRITICAL', count: workflows.filter((w) => w.riskLevel === 'CRITICAL').length, color: '#fb7185' },
    ],
    [workflows],
  );

  const statusDistribution = useMemo(
    () => [
      { name: 'Completed', count: summary?.completedCount ?? 0, color: '#34d399' },
      { name: 'Active', count: summary?.activeCount ?? 0, color: '#22d3ee' },
      { name: 'Awaiting Gate', count: summary?.waitingApprovalCount ?? 0, color: '#fbbf24' },
      { name: 'Failed', count: summary?.failedCount ?? 0, color: '#fb7185' },
    ],
    [summary],
  );

  const kpis = [
    {
      label: 'Total Workflows',
      value: summary?.totalWorkflows ?? 0,
      hint: 'Persisted in PostgreSQL',
      icon: Layers,
      accent: 'text-blue-400 bg-blue-500/10 border-blue-500/20',
    },
    {
      label: 'Active / Running',
      value: summary?.activeCount ?? 0,
      hint: 'Execution & recovery plane',
      icon: Activity,
      accent: 'text-cyan-400 bg-cyan-500/10 border-cyan-500/20',
    },
    {
      label: 'Pending Approvals',
      value: summary?.pendingApprovals ?? 0,
      hint: 'Paused at HITL gates',
      icon: Clock,
      accent: 'text-amber-400 bg-amber-500/10 border-amber-500/20',
    },
    {
      label: 'Completed Workflows',
      value: summary?.completedCount ?? 0,
      hint: 'Checkpoints verified',
      icon: CheckCircle2,
      accent: 'text-emerald-400 bg-emerald-500/10 border-emerald-500/20',
    },
    {
      label: 'Failed Workflows',
      value: summary?.failedCount ?? 0,
      hint: `${summary?.recoveringCount ?? 0} recovering`,
      icon: XCircle,
      accent: 'text-rose-400 bg-rose-500/10 border-rose-500/20',
    },
  ];

  return (
    <AppShell
      title="Governance Dashboard"
      subtitle="Real-time PostgreSQL metrics, risk distribution, and Socket.IO activity stream."
      actions={
        <div className="flex items-center gap-2">
          {token && <LiveIndicator state={live.connectionState} lastEventAt={live.lastEventAt} />}
          {token && (
            <Button
              variant="secondary"
              size="sm"
              onClick={() => void loadDashboard(token)}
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
        <LoadingState label="Verifying authentication session..." rows={3} />
      ) : !token ? (
        <EmptyState
          icon={LogIn}
          title="Sign in to open the live dashboard"
          description="Authenticate with the AEGIS backend API to monitor real workflows, approvals, and audit events."
          actionLabel="Sign In"
          onAction={() => {
            window.location.href = '/login';
          }}
        />
      ) : error ? (
        <ErrorState
          title="Dashboard API Error"
          message={error}
          onRetry={() => void loadDashboard(token)}
        />
      ) : loading && !summary ? (
        <LoadingState label="Loading live governance telemetry..." rows={4} />
      ) : (
        <>
          <section className="grid gap-4 sm:grid-cols-2 lg:grid-cols-5">
            {kpis.map((kpi) => {
              const Icon = kpi.icon;
              return (
                <Card key={kpi.label} className="transition hover:border-slate-700">
                  <CardContent className="p-5">
                    <div className="flex items-start justify-between">
                      <div>
                        <p className="text-xs font-medium text-slate-400">{kpi.label}</p>
                        <p className="mt-2 text-2xl font-bold tracking-tight text-white">
                          {kpi.value}
                        </p>
                      </div>
                      <div
                        className={`flex h-9 w-9 items-center justify-center rounded-lg border ${kpi.accent}`}
                      >
                        <Icon className="h-4 w-4" />
                      </div>
                    </div>
                    <p className="mt-2 text-[11px] text-slate-500">{kpi.hint}</p>
                  </CardContent>
                </Card>
              );
            })}
          </section>

          <section className="mt-6 grid gap-5 lg:grid-cols-12">
            <Card className="lg:col-span-6">
              <CardHeader>
                <CardTitle>Workflow Status Breakdown</CardTitle>
                <CardDescription>Live counts directly from PostgreSQL</CardDescription>
              </CardHeader>
              <CardContent className="h-[240px]">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={statusDistribution} margin={{ top: 8, right: 8, left: -24, bottom: 0 }}>
                    <CartesianGrid strokeDasharray="3 3" stroke="rgba(148,163,184,0.1)" vertical={false} />
                    <XAxis dataKey="name" stroke="#64748b" fontSize={11} tickLine={false} axisLine={false} />
                    <YAxis allowDecimals={false} stroke="#64748b" fontSize={11} tickLine={false} axisLine={false} />
                    <Tooltip
                      contentStyle={{
                        backgroundColor: '#0d1426',
                        borderColor: 'rgba(148,163,184,0.2)',
                        borderRadius: '8px',
                        fontSize: '12px',
                        color: '#e2e8f0',
                      }}
                    />
                    <Bar dataKey="count" radius={[6, 6, 0, 0]} maxBarSize={48}>
                      {statusDistribution.map((entry) => (
                        <Cell key={entry.name} fill={entry.color} />
                      ))}
                    </Bar>
                  </BarChart>
                </ResponsiveContainer>
              </CardContent>
            </Card>

            <Card className="lg:col-span-6">
              <CardHeader>
                <CardTitle>Risk Distribution</CardTitle>
                <CardDescription>Persisted workflows grouped by deterministic risk tier</CardDescription>
              </CardHeader>
              <CardContent className="h-[240px]">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={riskDistribution} margin={{ top: 8, right: 8, left: -24, bottom: 0 }}>
                    <CartesianGrid strokeDasharray="3 3" stroke="rgba(148,163,184,0.1)" vertical={false} />
                    <XAxis dataKey="name" stroke="#64748b" fontSize={11} tickLine={false} axisLine={false} />
                    <YAxis allowDecimals={false} stroke="#64748b" fontSize={11} tickLine={false} axisLine={false} />
                    <Tooltip
                      contentStyle={{
                        backgroundColor: '#0d1426',
                        borderColor: 'rgba(148,163,184,0.2)',
                        borderRadius: '8px',
                        fontSize: '12px',
                        color: '#e2e8f0',
                      }}
                    />
                    <Bar dataKey="count" radius={[6, 6, 0, 0]} maxBarSize={48}>
                      {riskDistribution.map((entry) => (
                        <Cell key={entry.name} fill={entry.color} />
                      ))}
                    </Bar>
                  </BarChart>
                </ResponsiveContainer>
              </CardContent>
            </Card>
          </section>

          <section className="mt-6 grid gap-5 lg:grid-cols-12">
            <div className="space-y-4 lg:col-span-7">
              <div className="flex items-center justify-between">
                <div>
                  <h2 className="text-sm font-semibold text-white">Recent Workflows</h2>
                  <p className="text-xs text-slate-400">Click any workflow to inspect trace &amp; controls</p>
                </div>
                <Button asChild variant="outline" size="sm">
                  <Link href="/workflows">
                    View All <ArrowUpRight className="h-3.5 w-3.5" />
                  </Link>
                </Button>
              </div>

              {workflows.length === 0 ? (
                <EmptyState
                  title="No persisted workflows yet"
                  description="Plan and create your first workflow in AI Agent Chat."
                  actionLabel="Open AI Agent Chat"
                  onAction={() => {
                    window.location.href = '/chat';
                  }}
                />
              ) : (
                <div className="space-y-3">
                  {workflows.slice(0, 5).map((wf) => (
                    <Link
                      key={wf.id}
                      href={`/workflows/${wf.id}`}
                      className="block rounded-xl border border-slate-800/80 bg-[#0b1120] p-4 transition hover:border-blue-500/40"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="min-w-0">
                          <p className="truncate text-sm font-medium text-white">{wf.title}</p>
                          <p className="font-mono text-[10px] text-slate-500">
                            {wf.traceId} · {wf.steps.filter((s) => s.status === 'COMPLETED').length}/
                            {wf.steps.length} steps
                          </p>
                        </div>
                        <Badge variant={statusBadge(wf.status)} className="font-mono text-[10px]">
                          {wf.status}
                        </Badge>
                      </div>
                    </Link>
                  ))}
                </div>
              )}
            </div>

            <Card className="lg:col-span-5">
              <CardHeader className="flex flex-row items-center justify-between space-y-0">
                <div>
                  <CardTitle>Recent Audit Activity</CardTitle>
                  <CardDescription className="mt-1">
                    {canViewAudit
                      ? 'Live PostgreSQL SHA-256 audit stream'
                      : 'Restricted to ADMIN & AUDITOR roles'}
                  </CardDescription>
                </div>
                {(summary?.pendingApprovals ?? 0) > 0 && (
                  <Button asChild variant="secondary" size="sm">
                    <Link href="/approvals">
                      <ShieldCheck className="h-3.5 w-3.5 text-amber-300" />
                      {summary?.pendingApprovals}
                    </Link>
                  </Button>
                )}
              </CardHeader>
              <CardContent className="space-y-2.5">
                {recentAudit.length === 0 ? (
                  <p className="py-6 text-center text-xs text-slate-500">
                    {canViewAudit
                      ? 'No audit events recorded yet.'
                      : 'Sign in as ADMIN or AUDITOR to view global audit logs.'}
                  </p>
                ) : (
                  recentAudit.map((event) => (
                    <div
                      key={event.id}
                      className="rounded-lg border border-slate-800/80 bg-[#090e1c]/80 p-3"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="truncate font-mono text-[11px] text-cyan-300">
                          {event.action}
                        </span>
                        <span className="shrink-0 text-[10px] text-slate-500">
                          {formatRelativeTime(event.createdAt)}
                        </span>
                      </div>
                      <p className="mt-1 text-[10px] text-slate-400">
                        {event.actorType}: {event.actorLabel} · {event.resourceType}
                      </p>
                    </div>
                  ))
                )}
              </CardContent>
            </Card>
          </section>
        </>
      )}
    </AppShell>
  );
}
