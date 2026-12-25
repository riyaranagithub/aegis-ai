'use client';

import React, { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import type { RealtimeAuditLogEvent } from '@aegis/shared';
import {
  AlertOctagon,
  ArrowLeft,
  Ban,
  CheckCircle2,
  Clock,
  DatabaseBackup,
  KeyRound,
  Loader2,
  Pause,
  Play,
  RefreshCw,
  RotateCcw,
  ShieldAlert,
  Terminal,
  Wrench,
  XCircle,
} from 'lucide-react';
import { useAuth } from '@/components/auth/auth-provider';
import { ErrorState, LoadingState } from '@/components/feedback/state-views';
import { AppShell } from '@/components/layout/app-shell';
import { ConfirmModal } from '@/components/modals/confirm-modal';
import { ExecutionTracePanel } from '@/components/monitoring/execution-trace-panel';
import { LiveIndicator } from '@/components/monitoring/live-indicator';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { useToast } from '@/components/ui/toaster';
import { useWorkflowLive } from '@/hooks/use-workflow-live';
import { cn, formatDateTime } from '@/lib/utils';
import { aegisApi, type CompensationAvailabilityDto } from '@/services/aegis-api';
import { auditApi, type PersistedWorkflowTrace } from '@/services/audit-api';

function statusBadgeVariant(status: string): 'emerald' | 'amber' | 'rose' | 'cyan' | 'neutral' {
  if (status === 'COMPLETED' || status === 'APPROVED' || status === 'SUCCEEDED') return 'emerald';
  if (status === 'WAITING_FOR_APPROVAL' || status === 'AWAITING_APPROVAL' || status === 'PENDING') {
    return 'amber';
  }
  if (status === 'FAILED' || status === 'REJECTED' || status === 'COMPENSATION_FAILED') return 'rose';
  if (status === 'RUNNING' || status === 'EXECUTING' || status === 'RECOVERING' || status === 'RETRYING') {
    return 'cyan';
  }
  return 'neutral';
}

export function LiveWorkflowDetail({ workflowId }: { workflowId: string }) {
  const { toast } = useToast();
  const { token, login } = useAuth();
  const [trace, setTrace] = useState<PersistedWorkflowTrace | null>(null);
  const [undoInfo, setUndoInfo] = useState<CompensationAvailabilityDto | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [signingIn, setSigningIn] = useState(false);
  const [actionLoading, setActionLoading] = useState(false);
  const [confirmAction, setConfirmAction] = useState<'cancel' | 'compensate' | null>(null);

  const loadTrace = useCallback(
    async (activeToken: string) => {
      setLoading(true);
      setError(null);
      try {
        const [data, avail] = await Promise.all([
          auditApi.getWorkflowTrace(activeToken, workflowId),
          aegisApi.compensation.availability(activeToken, workflowId).catch(() => null),
        ]);
        setTrace(data);
        setUndoInfo(avail);
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Failed to load persisted workflow trace.');
      } finally {
        setLoading(false);
      }
    },
    [workflowId],
  );

  useEffect(() => {
    if (token) void loadTrace(token);
  }, [token, loadTrace]);

  const handleEngineAction = async (
    action: 'run' | 'resume' | 'pause' | 'cancel' | 'recover' | 'compensate',
  ) => {
    if (!token) return;
    setActionLoading(true);
    try {
      if (action === 'run') await aegisApi.engine.run(token, workflowId);
      if (action === 'resume') await aegisApi.engine.resume(token, workflowId);
      if (action === 'pause') await aegisApi.engine.pause(token, workflowId);
      if (action === 'cancel') await aegisApi.engine.cancel(token, workflowId);
      if (action === 'recover') await aegisApi.recovery.recoverWorkflow(token, workflowId);
      if (action === 'compensate') {
        await aegisApi.compensation.execute(
          token,
          workflowId,
          'Authorized compensation initiated from Workflow Details monitor.',
        );
      }

      toast({
        variant: 'success',
        title: `Workflow action confirmed: ${action}`,
        description: 'Backend persisted the state change to PostgreSQL.',
      });
      await loadTrace(token);
    } catch (err) {
      toast({
        variant: 'error',
        title: `Action "${action}" failed`,
        description: err instanceof Error ? err.message : 'Backend rejected the operation.',
      });
    } finally {
      setActionLoading(false);
      setConfirmAction(null);
    }
  };

  const handleAuditCreated = useCallback((ev: RealtimeAuditLogEvent) => {
    setTrace((prev) => {
      if (!prev || prev.auditLogs.some((a) => a.id === ev.id)) return prev;
      return {
        ...prev,
        auditLogs: [...prev.auditLogs, ev],
        summary: { ...prev.summary, auditEventCount: prev.summary.auditEventCount + 1 },
      };
    });
  }, []);

  const live = useWorkflowLive({
    token,
    workflowId,
    onWorkflowUpdated: () => {
      if (token) void loadTrace(token);
    },
    onApprovalUpdated: () => {
      if (token) void loadTrace(token);
    },
    onAuditCreated: handleAuditCreated,
  });

  const handleDemoSignIn = async (email: string) => {
    setSigningIn(true);
    setError(null);
    try {
      const signedIn = await login(email, 'AegisDemo!2026');
      toast({
        variant: 'success',
        title: `Signed in as ${signedIn.role}`,
        description: `Connected live to PostgreSQL & Socket.IO (${signedIn.email}).`,
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Demo login failed.');
    } finally {
      setSigningIn(false);
    }
  };

  if (!token) {
    return (
      <AppShell
        title="Live Workflow Monitor"
        subtitle={`Workflow ${workflowId}`}
        actions={
          <Button asChild variant="outline" size="sm">
            <Link href="/history">
              <ArrowLeft className="h-3.5 w-3.5" /> History
            </Link>
          </Button>
        }
      >
        <Card className="mx-auto max-w-xl">
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-base">
              <KeyRound className="h-4 w-4 text-cyan-300" /> Sign in to view persisted trace
            </CardTitle>
            <CardDescription>
              Real-time workflow monitoring and audit logs require an authenticated JWT session.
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
          </CardContent>
        </Card>
      </AppShell>
    );
  }

  const wf = trace?.workflow;
  const sum = trace?.summary;
  const activeStep = trace?.steps.find((s) => s.id === sum?.activeStepId) ?? null;

  return (
    <AppShell
      title="Live Workflow Monitor"
      subtitle={wf ? `${wf.traceId} · Plan Hash ${wf.planHash.slice(0, 18)}…` : workflowId}
      actions={
        <div className="flex items-center gap-2">
          <LiveIndicator state={live.connectionState} lastEventAt={live.lastEventAt} />
          <Button asChild variant="outline" size="sm">
            <Link href="/history">
              <ArrowLeft className="h-3.5 w-3.5" /> History
            </Link>
          </Button>
          <Button variant="secondary" size="sm" onClick={() => void loadTrace(token)} disabled={loading}>
            <RefreshCw className={cn('h-3.5 w-3.5', loading && 'animate-spin')} />
          </Button>
        </div>
      }
    >
      {error ? (
        <ErrorState
          title="Could not load live workflow trace"
          message={error}
          onRetry={() => void loadTrace(token)}
        />
      ) : loading && !trace ? (
        <LoadingState label="Loading persisted execution trace from PostgreSQL..." rows={4} />
      ) : trace && wf && sum ? (
        <div className="space-y-6">
          {/* Status KPI Strip */}
          <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-6">
            <Card>
              <CardContent className="p-4">
                <p className="text-[10px] uppercase tracking-wider text-slate-500">Workflow State</p>
                <Badge variant={statusBadgeVariant(wf.status)} className="mt-2 font-mono text-[10px]">
                  {wf.status}
                </Badge>
              </CardContent>
            </Card>
            <Card>
              <CardContent className="p-4">
                <p className="text-[10px] uppercase tracking-wider text-slate-500">Active Step</p>
                <p className="mt-2 truncate font-mono text-xs font-medium text-cyan-300">
                  {activeStep ? `${activeStep.stepKey}: ${activeStep.toolName}` : 'None'}
                </p>
              </CardContent>
            </Card>
            <Card>
              <CardContent className="p-4">
                <p className="text-[10px] uppercase tracking-wider text-slate-500">Completed Steps</p>
                <p className="mt-1.5 font-mono text-xl font-semibold text-emerald-300">
                  {sum.completedStepCount}/{sum.totalStepCount}
                </p>
              </CardContent>
            </Card>
            <Card>
              <CardContent className="p-4">
                <p className="text-[10px] uppercase tracking-wider text-slate-500">Pending Approvals</p>
                <p className="mt-1.5 font-mono text-xl font-semibold text-amber-300">
                  {sum.pendingApprovalCount}
                </p>
              </CardContent>
            </Card>
            <Card>
              <CardContent className="p-4">
                <p className="text-[10px] uppercase tracking-wider text-slate-500">Errors</p>
                <p className="mt-1.5 font-mono text-xl font-semibold text-rose-300">
                  {sum.failedStepCount}
                </p>
              </CardContent>
            </Card>
            <Card>
              <CardContent className="p-4">
                <p className="text-[10px] uppercase tracking-wider text-slate-500">Recovery Status</p>
                <Badge
                  variant={
                    sum.recoveryStatus === 'MANUAL_REVIEW_REQUIRED'
                      ? 'rose'
                      : sum.recoveryStatus === 'RECOVERING'
                        ? 'cyan'
                        : sum.recoveryStatus === 'RECOVERED'
                          ? 'emerald'
                          : 'neutral'
                  }
                  className="mt-2 font-mono text-[10px]"
                >
                  {sum.recoveryStatus}
                </Badge>
              </CardContent>
            </Card>
          </div>

          {wf.failureReason && (
            <div className="flex items-start gap-2.5 rounded-lg border border-rose-500/30 bg-rose-500/10 p-3.5 text-xs text-rose-200">
              <AlertOctagon className="mt-0.5 h-4 w-4 shrink-0 text-rose-400" />
              <div>
                <p className="font-semibold">Failure Reason</p>
                <p className="mt-0.5 font-mono text-[11px]">{wf.failureReason}</p>
              </div>
            </div>
          )}

          {/* Header Summary + Real Backend Controls */}
          <Card>
            <CardContent className="flex flex-col justify-between gap-4 p-5 lg:flex-row lg:items-center">
              <div>
                <h2 className="text-lg font-semibold text-slate-100">{wf.title}</h2>
                <p className="mt-1 text-xs text-slate-400">{wf.userPrompt}</p>
                <div className="mt-3 flex flex-wrap gap-3 text-[11px] text-slate-400">
                  <span>
                    Requested by <strong className="text-slate-200">{wf.createdBy.name}</strong> (
                    {wf.createdBy.role})
                  </span>
                  <span>
                    Risk: {wf.riskLevel} ({wf.maxRiskScore}/100)
                  </span>
                  <span>Version: v{wf.version}</span>
                  <span>Created: {formatDateTime(wf.createdAt)}</span>
                </div>
              </div>

              <div className="flex flex-wrap gap-2">
                {wf.status === 'READY' && (
                  <Button
                    size="sm"
                    disabled={actionLoading}
                    onClick={() => void handleEngineAction('run')}
                  >
                    <Play className="h-3.5 w-3.5" /> Run
                  </Button>
                )}
                {(wf.status === 'PAUSED' || wf.status === 'WAITING_FOR_APPROVAL') && (
                  <Button
                    size="sm"
                    disabled={actionLoading}
                    onClick={() => void handleEngineAction('resume')}
                  >
                    <Play className="h-3.5 w-3.5" /> Resume
                  </Button>
                )}
                {wf.status === 'RUNNING' && (
                  <Button
                    size="sm"
                    variant="secondary"
                    disabled={actionLoading}
                    onClick={() => void handleEngineAction('pause')}
                  >
                    <Pause className="h-3.5 w-3.5" /> Pause
                  </Button>
                )}
                {(wf.status === 'FAILED' || wf.status === 'RECOVERING') && (
                  <Button
                    size="sm"
                    variant="secondary"
                    disabled={actionLoading}
                    onClick={() => void handleEngineAction('recover')}
                  >
                    <Wrench className="h-3.5 w-3.5" /> Recover
                  </Button>
                )}
                {undoInfo?.canUndoAny && (
                  <Button
                    size="sm"
                    variant="secondary"
                    disabled={actionLoading}
                    onClick={() => setConfirmAction('compensate')}
                  >
                    <RotateCcw className="h-3.5 w-3.5" /> Undo / Compensate
                  </Button>
                )}
                {!['COMPLETED', 'CANCELLED', 'ROLLED_BACK'].includes(wf.status) && (
                  <Button
                    size="sm"
                    variant="ghost"
                    className="text-rose-300 hover:text-rose-200"
                    disabled={actionLoading}
                    onClick={() => setConfirmAction('cancel')}
                  >
                    <Ban className="h-3.5 w-3.5" /> Cancel
                  </Button>
                )}
              </div>
            </CardContent>
          </Card>

          <ConfirmModal
            open={confirmAction !== null}
            onOpenChange={(open) => {
              if (!open) setConfirmAction(null);
            }}
            title={
              confirmAction === 'compensate'
                ? 'Execute Saga Compensation?'
                : 'Cancel Workflow Execution?'
            }
            description={
              confirmAction === 'compensate'
                ? 'This calls POST /api/v1/compensation/workflows/:id/execute to run eligible rollback/compensation handlers in PostgreSQL.'
                : 'This calls POST /api/v1/engine/workflows/:id/cancel and permanently terminates this workflow.'
            }
            confirmLabel={confirmAction === 'compensate' ? 'Execute Compensation' : 'Cancel Workflow'}
            variant="danger"
            loading={actionLoading}
            onConfirm={() => {
              if (confirmAction) void handleEngineAction(confirmAction);
            }}
          />

          <Tabs defaultValue="trace">
            <TabsList>
              <TabsTrigger value="trace">
                <Terminal className="h-3.5 w-3.5" /> Audit Trace ({trace.auditLogs.length})
              </TabsTrigger>
              <TabsTrigger value="steps">
                <CheckCircle2 className="h-3.5 w-3.5" /> Steps ({trace.steps.length})
              </TabsTrigger>
              <TabsTrigger value="checkpoints">
                <DatabaseBackup className="h-3.5 w-3.5" /> Checkpoints ({trace.checkpoints.length})
              </TabsTrigger>
              <TabsTrigger value="approvals">
                <ShieldAlert className="h-3.5 w-3.5" /> Approvals ({trace.approvals.length})
              </TabsTrigger>
              <TabsTrigger value="compensations">
                <RotateCcw className="h-3.5 w-3.5" /> Compensations ({trace.compensationLogs.length})
              </TabsTrigger>
            </TabsList>

            <TabsContent value="trace">
              <Card>
                <CardHeader>
                  <CardTitle className="text-sm">Persisted Execution Trace (Append-Only)</CardTitle>
                  <CardDescription>
                    Every event is SHA-256 hash-chained in PostgreSQL and streamed live via Socket.IO.
                  </CardDescription>
                </CardHeader>
                <CardContent>
                  <ExecutionTracePanel events={trace.auditLogs} />
                </CardContent>
              </Card>
            </TabsContent>

            <TabsContent value="steps">
              <Card>
                <CardContent className="divide-y divide-slate-800/70 p-4">
                  {trace.steps.map((step) => (
                    <div key={step.id} className="flex flex-col gap-2 py-3.5 sm:flex-row sm:items-start sm:justify-between">
                      <div className="space-y-1">
                        <div className="flex flex-wrap items-center gap-2">
                          {step.status === 'COMPLETED' ? (
                            <CheckCircle2 className="h-4 w-4 text-emerald-400" />
                          ) : step.status === 'FAILED' ? (
                            <XCircle className="h-4 w-4 text-rose-400" />
                          ) : step.status === 'RUNNING' || step.status === 'RETRYING' ? (
                            <Loader2 className="h-4 w-4 animate-spin text-cyan-400" />
                          ) : (
                            <Clock className="h-4 w-4 text-amber-400" />
                          )}
                          <span className="font-mono text-xs font-semibold text-slate-100">
                            {step.stepKey} · {step.toolName}
                          </span>
                          <Badge variant={statusBadgeVariant(step.status)} className="text-[10px]">
                            {step.status}
                          </Badge>
                          <Badge variant="neutral" className="text-[10px]">
                            {step.policyDecision}
                          </Badge>
                        </div>
                        <p className="text-xs text-slate-400">{step.description}</p>
                        {step.errorMessage && (
                          <p className="font-mono text-[11px] text-rose-300">{step.errorMessage}</p>
                        )}
                      </div>
                      <div className="shrink-0 text-right font-mono text-[10px] text-slate-500">
                        <p>attempts: {step.attemptCount}</p>
                        <p>risk: {step.riskLevel} ({step.riskScore})</p>
                      </div>
                    </div>
                  ))}
                </CardContent>
              </Card>
            </TabsContent>

            <TabsContent value="checkpoints">
              <Card>
                <CardContent className="overflow-x-auto p-4">
                  <table className="w-full min-w-[680px] text-left text-xs">
                    <thead>
                      <tr className="border-b border-slate-800 text-slate-500">
                        <th className="pb-2">Seq</th>
                        <th className="pb-2">Phase</th>
                        <th className="pb-2">Status</th>
                        <th className="pb-2">Attempt</th>
                        <th className="pb-2">State Hash</th>
                        <th className="pb-2 text-right">Recorded</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-800/60 font-mono text-[11px]">
                      {trace.checkpoints.map((cp) => (
                        <tr key={cp.id}>
                          <td className="py-2.5">#{cp.checkpointSeq}</td>
                          <td className="py-2.5 text-cyan-300">{cp.phase}</td>
                          <td className="py-2.5">{cp.stepStatusAtSnapshot}</td>
                          <td className="py-2.5">{cp.attemptNo}</td>
                          <td className="py-2.5 text-violet-300">{cp.stateHash.slice(0, 22)}…</td>
                          <td className="py-2.5 text-right font-sans text-slate-400">
                            {formatDateTime(cp.createdAt)}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </CardContent>
              </Card>
            </TabsContent>

            <TabsContent value="approvals">
              <Card>
                <CardContent className="divide-y divide-slate-800/70 p-4">
                  {trace.approvals.length === 0 ? (
                    <p className="py-6 text-center text-xs text-slate-500">
                      No approval gates were required for this workflow.
                    </p>
                  ) : (
                    trace.approvals.map((a) => (
                      <div key={a.id} className="space-y-1 py-3">
                        <div className="flex flex-wrap items-center gap-2">
                          <Badge variant={statusBadgeVariant(a.status)} className="text-[10px]">
                            {a.status}
                          </Badge>
                          <span className="font-mono text-xs text-slate-100">{a.toolName}</span>
                          <span className="text-[11px] text-slate-400">
                            Risk {a.riskLevel} ({a.riskScore})
                          </span>
                        </div>
                        <p className="text-xs text-slate-400">{a.humanSummary}</p>
                        <p className="text-[11px] text-slate-500">
                          Requested by {a.requestedBy.name}
                          {a.decidedBy ? ` · Decided by ${a.decidedBy.name}` : ''}
                          {a.decidedAt ? ` at ${formatDateTime(a.decidedAt)}` : ''}
                        </p>
                      </div>
                    ))
                  )}
                </CardContent>
              </Card>
            </TabsContent>

            <TabsContent value="compensations">
              <Card>
                <CardContent className="divide-y divide-slate-800/70 p-4">
                  {trace.compensationLogs.length === 0 ? (
                    <p className="py-6 text-center text-xs text-slate-500">
                      No compensation or rollback records exist for this workflow.
                    </p>
                  ) : (
                    trace.compensationLogs.map((c) => (
                      <div key={c.id} className="space-y-1 py-3">
                        <div className="flex items-center gap-2">
                          <Badge variant={statusBadgeVariant(c.status)} className="text-[10px]">
                            {c.status}
                          </Badge>
                          <span className="font-mono text-xs text-violet-300">{c.actionType}</span>
                        </div>
                        {c.reason && <p className="text-xs text-slate-400">{c.reason}</p>}
                        {c.errorMessage && (
                          <p className="font-mono text-[11px] text-rose-300">{c.errorMessage}</p>
                        )}
                        <p className="text-[10px] text-slate-500">{formatDateTime(c.createdAt)}</p>
                      </div>
                    ))
                  )}
                </CardContent>
              </Card>
            </TabsContent>
          </Tabs>
        </div>
      ) : null}
    </AppShell>
  );
}
