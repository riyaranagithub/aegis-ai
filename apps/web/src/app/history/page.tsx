'use client';

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { RiskLevel, WorkflowStatus, type RealtimeAuditLogEvent } from '@aegis/shared';
import {
  CheckCircle2,
  Database,
  ExternalLink,
  FileLock2,
  History,
  KeyRound,
  LayoutGrid,
  List,
  Radio,
  RefreshCw,
  Search,
  ShieldAlert,
  ShieldCheck,
  X,
} from 'lucide-react';
import { useAuth } from '@/components/auth/auth-provider';
import { EmptyState, ErrorState, LoadingState } from '@/components/feedback/state-views';
import { AppShell } from '@/components/layout/app-shell';
import { ExecutionTracePanel } from '@/components/monitoring/execution-trace-panel';
import { LiveIndicator } from '@/components/monitoring/live-indicator';
import { RiskBadge, WorkflowStatusBadge } from '@/components/status-badges';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { useToast } from '@/components/ui/toaster';
import { WorkflowCard } from '@/components/workflow/workflow-card';
import { useWorkflowLive } from '@/hooks/use-workflow-live';
import { useAegisMock } from '@/lib/mock-store';
import { formatDateTime, formatDuration } from '@/lib/utils';
import {
  auditApi,
  type AuditVerifyResult,
  type LiveWorkflowSummary,
  type PersistedWorkflowListItem,
} from '@/services/audit-api';
import { mockApiService } from '@/services/mock-api';

export default function ExecutionHistoryPage() {
  const { workflows, auditTrail } = useAegisMock();
  const { token: authToken, login: authLogin } = useAuth();
  const { toast } = useToast();

  const [mode, setMode] = useState<'live' | 'mock'>('live');
  const token = authToken;
  const [signingIn, setSigningIn] = useState(false);

  // Live backend PostgreSQL + Socket.IO state
  const [liveWorkflows, setLiveWorkflows] = useState<PersistedWorkflowListItem[]>([]);
  const [liveAuditEvents, setLiveAuditEvents] = useState<RealtimeAuditLogEvent[]>([]);
  const [liveSummary, setLiveSummary] = useState<LiveWorkflowSummary | null>(null);
  const [liveVerify, setLiveVerify] = useState<AuditVerifyResult | null>(null);
  const [verifying, setVerifying] = useState(false);
  const [liveLoading, setLiveLoading] = useState(false);
  const [liveError, setLiveError] = useState<string | null>(null);

  // Mock filters & state
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<string>('ALL');
  const [riskFilter, setRiskFilter] = useState<string>('ALL');
  const [viewMode, setViewMode] = useState<'table' | 'grid'>('table');
  const [verifiedAt, setVerifiedAt] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const loadLiveData = useCallback(async (activeToken: string) => {
    setLiveLoading(true);
    setLiveError(null);
    try {
      const [wfs, auditRes, summary] = await Promise.all([
        auditApi.listPersistedWorkflows(activeToken),
        auditApi.listAuditLogs(activeToken, { limit: 150 }),
        auditApi.getLiveSummary(activeToken),
      ]);
      setLiveWorkflows(wfs);
      setLiveAuditEvents(auditRes.events);
      setLiveSummary(summary);
    } catch (err) {
      setLiveError(err instanceof Error ? err.message : 'Failed to load live audit history.');
    } finally {
      setLiveLoading(false);
    }
  }, []);

  useEffect(() => {
    if (mode === 'live' && token) {
      void loadLiveData(token);
    }
  }, [mode, token, loadLiveData]);

  const handleIncomingAudit = useCallback((ev: RealtimeAuditLogEvent) => {
    setLiveAuditEvents((prev) => {
      if (prev.some((p) => p.id === ev.id)) return prev;
      return [ev, ...prev].slice(0, 200);
    });
  }, []);

  const liveSocket = useWorkflowLive({
    token: mode === 'live' ? token : null,
    subscribeMonitoring: true,
    subscribeAudit: true,
    onAuditCreated: handleIncomingAudit,
    onWorkflowUpdated: () => {
      if (token) void loadLiveData(token);
    },
    onApprovalUpdated: () => {
      if (token) void loadLiveData(token);
    },
  });

  const handleDemoSignIn = async (email: string) => {
    setSigningIn(true);
    setLiveError(null);
    try {
      const signedIn = await authLogin(email, 'AegisDemo!2026');
      toast({
        variant: 'success',
        title: `Signed in as ${signedIn.role}`,
        description: `Connected to live PostgreSQL audit trail (${signedIn.email}).`,
      });
    } catch (err) {
      setLiveError(err instanceof Error ? err.message : 'Demo login failed.');
    } finally {
      setSigningIn(false);
    }
  };

  const handleLiveVerify = async () => {
    if (!token) return;
    setVerifying(true);
    try {
      const res = await auditApi.verifyIntegrity(token);
      setLiveVerify(res);
      toast({
        variant: res.valid ? 'success' : 'error',
        title: res.valid ? 'SHA-256 audit chain verified' : 'Audit chain integrity alert',
        description: res.valid
          ? `${res.checkedCount} persisted PostgreSQL record(s) verified intact.`
          : `Chain broken at log ID ${res.brokenLogId ?? 'unknown'}.`,
      });
    } catch (err) {
      toast({
        variant: 'error',
        title: 'Verification failed',
        description: err instanceof Error ? err.message : 'Could not verify audit chain.',
      });
    } finally {
      setVerifying(false);
    }
  };

  const hasFilters = search.trim() !== '' || statusFilter !== 'ALL' || riskFilter !== 'ALL';

  const clearFilters = () => {
    setSearch('');
    setStatusFilter('ALL');
    setRiskFilter('ALL');
  };

  const handleRefreshMock = async (simulateError = false) => {
    setLoading(true);
    setError(null);
    const res = await mockApiService.fetchSnapshot({ simulateError });
    setLoading(false);
    if (res.error) {
      setError(res.error.message);
      return;
    }
    toast({
      variant: 'simulated',
      title: 'History refreshed (Mock)',
      description: 'Displaying current local workflow records.',
    });
  };

  const filteredWorkflows = useMemo(() => {
    const q = search.trim().toLowerCase();
    return workflows.filter((wf) => {
      const matchesQuery =
        !q ||
        wf.title.toLowerCase().includes(q) ||
        wf.traceId.toLowerCase().includes(q) ||
        wf.requestedBy.toLowerCase().includes(q);
      const matchesStatus = statusFilter === 'ALL' || wf.status === statusFilter;
      const matchesRisk = riskFilter === 'ALL' || wf.riskLevel === riskFilter;
      return matchesQuery && matchesStatus && matchesRisk;
    });
  }, [workflows, search, statusFilter, riskFilter]);

  const handleVerifyMockChain = () => {
    const label = new Date().toLocaleTimeString('en-IN', {
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hour12: false,
    });
    setVerifiedAt(label);
    toast({
      variant: 'simulated',
      title: 'Simulated integrity check complete',
      description: 'Switch to Live Backend mode for real PostgreSQL SHA-256 verification.',
    });
  };

  return (
    <AppShell
      title="Execution History & Audit"
      subtitle="Live PostgreSQL SHA-256 audit stream with Socket.IO updates, plus local demo mock view."
      actions={
        <div className="flex flex-wrap items-center gap-2">
          {mode === 'live' && (
            <LiveIndicator state={liveSocket.connectionState} lastEventAt={liveSocket.lastEventAt} />
          )}
          <div className="inline-flex rounded-lg border border-slate-800 bg-[#090e1c] p-0.5 text-xs">
            <button
              type="button"
              onClick={() => setMode('live')}
              className={`cursor-pointer rounded-md px-2.5 py-1 font-medium transition ${
                mode === 'live' ? 'bg-blue-600/25 text-blue-200' : 'text-slate-400 hover:text-white'
              }`}
            >
              <Radio className="mr-1 inline h-3 w-3" /> Live Backend
            </button>
            <button
              type="button"
              onClick={() => setMode('mock')}
              className={`cursor-pointer rounded-md px-2.5 py-1 font-medium transition ${
                mode === 'mock' ? 'bg-slate-800 text-white' : 'text-slate-400 hover:text-white'
              }`}
            >
              Demo Mock
            </button>
          </div>
          {mode === 'live' && token ? (
            <Button
              variant="secondary"
              size="sm"
              onClick={() => void loadLiveData(token)}
              disabled={liveLoading}
            >
              <RefreshCw className={`h-3.5 w-3.5 ${liveLoading ? 'animate-spin' : ''}`} />
            </Button>
          ) : (
            <Button
              variant="secondary"
              size="sm"
              onClick={() => void handleRefreshMock(false)}
              disabled={loading}
            >
              <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
            </Button>
          )}
        </div>
      }
    >
      {mode === 'live' ? (
        !token ? (
          <Card className="mx-auto max-w-2xl">
            <CardHeader>
              <CardTitle className="flex items-center gap-2 text-base">
                <KeyRound className="h-4 w-4 text-cyan-300" /> Sign in for Live PostgreSQL & Socket.IO Audit
              </CardTitle>
              <CardDescription>
                Audit trail access is restricted to <strong>ADMIN</strong> and <strong>AUDITOR</strong>{' '}
                roles. Ordinary users cannot view global audit logs or modify any history.
              </CardDescription>
            </CardHeader>
            <CardContent className="flex flex-wrap gap-2">
              <Button
                size="sm"
                disabled={signingIn}
                onClick={() => void handleDemoSignIn('auditor@aegis-demo.local')}
              >
                Demo Auditor Sign-In
              </Button>
              <Button
                size="sm"
                variant="secondary"
                disabled={signingIn}
                onClick={() => void handleDemoSignIn('admin@aegis-demo.local')}
              >
                Demo Admin Sign-In
              </Button>
              <Button size="sm" variant="ghost" onClick={() => setMode('mock')}>
                View Demo Mock Instead
              </Button>
            </CardContent>
          </Card>
        ) : liveError ? (
          <ErrorState
            title="Could not load live audit history"
            message={liveError}
            onRetry={() => void loadLiveData(token)}
          />
        ) : liveLoading && liveWorkflows.length === 0 && liveAuditEvents.length === 0 ? (
          <LoadingState label="Connecting to PostgreSQL audit log & Socket.IO stream..." rows={4} />
        ) : (
          <div className="space-y-6">
            {liveSummary && (
              <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-6">
                <Card>
                  <CardContent className="p-3.5">
                    <p className="text-[10px] uppercase text-slate-500">Total Workflows</p>
                    <p className="mt-1 font-mono text-xl font-semibold text-white">
                      {liveSummary.totalWorkflows}
                    </p>
                  </CardContent>
                </Card>
                <Card>
                  <CardContent className="p-3.5">
                    <p className="text-[10px] uppercase text-slate-500">Active / Running</p>
                    <p className="mt-1 font-mono text-xl font-semibold text-cyan-300">
                      {liveSummary.activeCount}
                    </p>
                  </CardContent>
                </Card>
                <Card>
                  <CardContent className="p-3.5">
                    <p className="text-[10px] uppercase text-slate-500">Pending Approvals</p>
                    <p className="mt-1 font-mono text-xl font-semibold text-amber-300">
                      {liveSummary.pendingApprovals}
                    </p>
                  </CardContent>
                </Card>
                <Card>
                  <CardContent className="p-3.5">
                    <p className="text-[10px] uppercase text-slate-500">Completed</p>
                    <p className="mt-1 font-mono text-xl font-semibold text-emerald-300">
                      {liveSummary.completedCount}
                    </p>
                  </CardContent>
                </Card>
                <Card>
                  <CardContent className="p-3.5">
                    <p className="text-[10px] uppercase text-slate-500">Failed</p>
                    <p className="mt-1 font-mono text-xl font-semibold text-rose-300">
                      {liveSummary.failedCount}
                    </p>
                  </CardContent>
                </Card>
                <Card>
                  <CardContent className="p-3.5">
                    <p className="text-[10px] uppercase text-slate-500">Live Sockets</p>
                    <p className="mt-1 font-mono text-xl font-semibold text-violet-300">
                      {liveSummary.connectedSocketClients}
                    </p>
                  </CardContent>
                </Card>
              </div>
            )}

            <Tabs defaultValue="audit">
              <TabsList>
                <TabsTrigger value="audit">
                  <FileLock2 className="h-3.5 w-3.5" /> Live Audit Stream ({liveAuditEvents.length})
                </TabsTrigger>
                <TabsTrigger value="workflows">
                  <Database className="h-3.5 w-3.5" /> Persisted Workflows ({liveWorkflows.length})
                </TabsTrigger>
              </TabsList>

              <TabsContent value="audit">
                <Card>
                  <CardHeader className="flex flex-col justify-between gap-3 sm:flex-row sm:items-center">
                    <div>
                      <CardTitle>PostgreSQL Append-Only Audit Trail</CardTitle>
                      <CardDescription className="mt-1">
                        Credentials redacted before SHA-256 hash chaining. Updates stream live via Socket.IO.
                      </CardDescription>
                    </div>
                    <div className="flex items-center gap-2">
                      {liveVerify && (
                        <Badge variant={liveVerify.valid ? 'emerald' : 'rose'}>
                          {liveVerify.valid ? (
                            <>
                              <CheckCircle2 className="h-3 w-3" /> Verified ({liveVerify.checkedCount})
                            </>
                          ) : (
                            <>
                              <ShieldAlert className="h-3 w-3" /> Broken at {liveVerify.brokenLogId?.slice(0, 8)}
                            </>
                          )}
                        </Badge>
                      )}
                      <Button
                        variant="secondary"
                        size="sm"
                        onClick={() => void handleLiveVerify()}
                        disabled={verifying}
                      >
                        <ShieldCheck className="h-3.5 w-3.5 text-cyan-300" />
                        {verifying ? 'Verifying...' : 'Verify SHA-256 Chain'}
                      </Button>
                    </div>
                  </CardHeader>
                  <CardContent>
                    <ExecutionTracePanel events={liveAuditEvents} />
                  </CardContent>
                </Card>
              </TabsContent>

              <TabsContent value="workflows">
                <Card>
                  <CardContent className="overflow-x-auto p-4">
                    {liveWorkflows.length === 0 ? (
                      <EmptyState
                        icon={Database}
                        title="No persisted workflows yet"
                        description="Create and run a workflow through /api/v1/engine/workflows to inspect its live execution trace."
                      />
                    ) : (
                      <table className="w-full min-w-[740px] text-left text-xs">
                        <thead>
                          <tr className="border-b border-slate-800/80 text-slate-500">
                            <th className="pb-3 font-medium">Workflow</th>
                            <th className="pb-3 font-medium">Status</th>
                            <th className="pb-3 font-medium">Risk</th>
                            <th className="pb-3 font-medium">Steps</th>
                            <th className="pb-3 font-medium">Updated</th>
                            <th className="pb-3 text-right font-medium">Live Trace</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-800/60">
                          {liveWorkflows.map((wf) => (
                            <tr key={wf.id} className="hover:bg-slate-800/25">
                              <td className="py-3 pr-3">
                                <p className="font-medium text-slate-100">{wf.title}</p>
                                <p className="font-mono text-[10px] text-slate-500">{wf.traceId}</p>
                              </td>
                              <td className="py-3 pr-3">
                                <Badge variant="neutral" className="font-mono text-[10px]">
                                  {wf.status}
                                </Badge>
                              </td>
                              <td className="py-3 pr-3 font-mono text-[11px] text-slate-300">
                                {wf.riskLevel} ({wf.maxRiskScore})
                              </td>
                              <td className="py-3 pr-3 font-mono text-slate-400">
                                {wf.steps.filter((s) => s.status === 'COMPLETED').length}/{wf.steps.length}
                              </td>
                              <td className="py-3 pr-3 text-slate-400">
                                {formatDateTime(wf.updatedAt)}
                              </td>
                              <td className="py-3 text-right">
                                <Button asChild variant="ghost" size="sm">
                                  <Link href={`/workflows/${wf.id}`}>
                                    Monitor <ExternalLink className="h-3.5 w-3.5" />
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
              </TabsContent>
            </Tabs>
          </div>
        )
      ) : error ? (
        <ErrorState
          title="Could not load execution history"
          message={error}
          onRetry={() => void handleRefreshMock(false)}
        />
      ) : loading ? (
        <LoadingState label="Loading mock execution history..." rows={4} />
      ) : (
        <Tabs defaultValue="runs">
          <TabsList>
            <TabsTrigger value="runs">
              <History className="h-3.5 w-3.5" /> Workflow Runs ({filteredWorkflows.length})
            </TabsTrigger>
            <TabsTrigger value="audit">
              <FileLock2 className="h-3.5 w-3.5" /> Audit Trail ({auditTrail.length})
            </TabsTrigger>
          </TabsList>

          <TabsContent value="runs">
            <Card>
              <CardHeader className="space-y-4">
                <div className="flex flex-col gap-3 md:flex-row md:items-center md:justify-between">
                  <div className="relative w-full md:max-w-sm">
                    <Search className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-slate-500" />
                    <Input
                      value={search}
                      onChange={(e) => setSearch(e.target.value)}
                      placeholder="Search title, trace ID, or requester..."
                      className="pl-9"
                    />
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <select
                      value={statusFilter}
                      onChange={(e) => setStatusFilter(e.target.value)}
                      className="h-9 rounded-lg border border-slate-700/80 bg-[#090e1c] px-3 text-xs text-slate-200 focus:border-blue-500 focus:outline-none"
                      aria-label="Filter by workflow status"
                    >
                      <option value="ALL">All Statuses</option>
                      <option value={WorkflowStatus.COMPLETED}>Completed</option>
                      <option value={WorkflowStatus.EXECUTING}>Running</option>
                      <option value={WorkflowStatus.AWAITING_APPROVAL}>Pending Approval</option>
                      <option value={WorkflowStatus.FAILED}>Failed</option>
                      <option value={WorkflowStatus.ROLLED_BACK}>Rolled Back</option>
                      <option value={WorkflowStatus.REJECTED}>Rejected</option>
                    </select>

                    <select
                      value={riskFilter}
                      onChange={(e) => setRiskFilter(e.target.value)}
                      className="h-9 rounded-lg border border-slate-700/80 bg-[#090e1c] px-3 text-xs text-slate-200 focus:border-blue-500 focus:outline-none"
                      aria-label="Filter by risk level"
                    >
                      <option value="ALL">All Risk Levels</option>
                      <option value={RiskLevel.LOW}>LOW</option>
                      <option value={RiskLevel.MEDIUM}>MEDIUM</option>
                      <option value={RiskLevel.HIGH}>HIGH</option>
                      <option value={RiskLevel.CRITICAL}>CRITICAL</option>
                    </select>

                    {hasFilters && (
                      <Button variant="ghost" size="sm" onClick={clearFilters}>
                        <X className="h-3.5 w-3.5" /> Clear
                      </Button>
                    )}

                    <div className="inline-flex rounded-lg border border-slate-800 bg-[#090e1c] p-0.5">
                      <button
                        type="button"
                        onClick={() => setViewMode('table')}
                        aria-label="Table view"
                        className={`rounded-md p-1.5 cursor-pointer ${
                          viewMode === 'table'
                            ? 'bg-slate-800 text-white'
                            : 'text-slate-500 hover:text-slate-200'
                        }`}
                      >
                        <List className="h-3.5 w-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => setViewMode('grid')}
                        aria-label="Card grid view"
                        className={`rounded-md p-1.5 cursor-pointer ${
                          viewMode === 'grid'
                            ? 'bg-slate-800 text-white'
                            : 'text-slate-500 hover:text-slate-200'
                        }`}
                      >
                        <LayoutGrid className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </div>
                </div>
              </CardHeader>

              <CardContent className={viewMode === 'table' ? 'overflow-x-auto' : undefined}>
                {filteredWorkflows.length === 0 ? (
                  <EmptyState
                    icon={Search}
                    title="No matching workflows"
                    description="Adjust your search query or clear the active status/risk filters."
                    actionLabel={hasFilters ? 'Clear Filters' : undefined}
                    onAction={hasFilters ? clearFilters : undefined}
                  />
                ) : viewMode === 'grid' ? (
                  <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
                    {filteredWorkflows.map((wf) => (
                      <WorkflowCard key={wf.id} workflow={wf} />
                    ))}
                  </div>
                ) : (
                  <table className="w-full min-w-[760px] text-left text-xs">
                    <thead>
                      <tr className="border-b border-slate-800/80 text-slate-500">
                        <th className="pb-3 font-medium">Workflow</th>
                        <th className="pb-3 font-medium">Status</th>
                        <th className="pb-3 font-medium">Risk</th>
                        <th className="pb-3 font-medium">Requester</th>
                        <th className="pb-3 font-medium">Started</th>
                        <th className="pb-3 font-medium">Duration</th>
                        <th className="pb-3 text-right font-medium">Details</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-800/60">
                      {filteredWorkflows.map((wf) => (
                        <tr key={wf.id} className="transition hover:bg-slate-800/25">
                          <td className="py-3.5 pr-3">
                            <p className="font-medium text-slate-100">{wf.title}</p>
                            <p className="mt-0.5 font-mono text-[10px] text-slate-500">
                              {wf.traceId} · {wf.steps.length} steps
                            </p>
                          </td>
                          <td className="py-3.5 pr-3">
                            <WorkflowStatusBadge status={wf.status} />
                          </td>
                          <td className="py-3.5 pr-3">
                            <RiskBadge level={wf.riskLevel} score={wf.maxRiskScore} />
                          </td>
                          <td className="py-3.5 pr-3 text-slate-300">{wf.requestedBy}</td>
                          <td className="py-3.5 pr-3 text-slate-400">
                            {wf.startedAt ? formatDateTime(wf.startedAt) : '—'}
                          </td>
                          <td className="py-3.5 pr-3 font-mono text-slate-400">
                            {formatDuration(wf.startedAt, wf.completedAt)}
                          </td>
                          <td className="py-3.5 text-right">
                            <Button asChild variant="ghost" size="sm">
                              <Link href={`/workflows/${wf.id}`}>
                                Inspect <ExternalLink className="h-3.5 w-3.5" />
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
          </TabsContent>

          <TabsContent value="audit">
            <Card>
              <CardHeader className="flex flex-col justify-between gap-3 sm:flex-row sm:items-center">
                <div>
                  <CardTitle>Hash-Chained Audit Trail (Simulated)</CardTitle>
                  <CardDescription className="mt-1">
                    Demo mock records. Switch to Live Backend mode for real PostgreSQL SHA-256 verification.
                  </CardDescription>
                </div>
                <div className="flex items-center gap-2">
                  {verifiedAt && (
                    <Badge variant="cyan">
                      <CheckCircle2 className="h-3 w-3" /> Mock Checked ({verifiedAt})
                    </Badge>
                  )}
                  <Button variant="secondary" size="sm" onClick={handleVerifyMockChain}>
                    <ShieldCheck className="h-3.5 w-3.5 text-cyan-300" /> Verify Integrity (Mock)
                  </Button>
                </div>
              </CardHeader>
              <CardContent className="overflow-x-auto">
                <table className="w-full min-w-[780px] text-left text-xs">
                  <thead>
                    <tr className="border-b border-slate-800/80 text-slate-500">
                      <th className="pb-3 font-medium">Action</th>
                      <th className="pb-3 font-medium">Actor</th>
                      <th className="pb-3 font-medium">Resource</th>
                      <th className="pb-3 font-medium">Prev Hash</th>
                      <th className="pb-3 font-medium">Event Hash</th>
                      <th className="pb-3 text-right font-medium">Timestamp</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-800/60 font-mono text-[11px]">
                    {auditTrail.map((entry) => (
                      <tr key={entry.id} className="hover:bg-slate-800/25">
                        <td className="py-3 pr-3 text-cyan-300">{entry.action}</td>
                        <td className="py-3 pr-3 font-sans text-xs text-slate-300">
                          <Badge variant="neutral" className="mr-1.5 text-[10px]">
                            {entry.actorType}
                          </Badge>
                          {entry.actor}
                        </td>
                        <td className="py-3 pr-3 text-slate-400">{entry.resource}</td>
                        <td className="py-3 pr-3 text-slate-500">{entry.prevHash}</td>
                        <td className="py-3 pr-3 text-violet-300">{entry.eventHash}</td>
                        <td className="py-3 text-right font-sans text-xs text-slate-400">
                          {formatDateTime(entry.timestamp)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </CardContent>
            </Card>
          </TabsContent>
        </Tabs>
      )}
    </AppShell>
  );
}
