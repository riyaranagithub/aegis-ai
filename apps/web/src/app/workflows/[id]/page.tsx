'use client';

import React, { useState } from 'react';
import Link from 'next/link';
import { useParams, useRouter } from 'next/navigation';
import { LogLevel, StepStatus, WorkflowStatus } from '@aegis/shared';
import {
  AlertOctagon,
  ArrowLeft,
  CheckCircle2,
  Clock,
  DatabaseBackup,
  Fingerprint,
  FlaskConical,
  Loader2,
  RotateCcw,
  ShieldCheck,
  Terminal,
  XCircle,
} from 'lucide-react';
import { EmptyState } from '@/components/feedback/state-views';
import { AppShell } from '@/components/layout/app-shell';
import { LiveWorkflowDetail } from '@/components/monitoring/live-workflow-detail';
import { ConfirmModal } from '@/components/modals/confirm-modal';
import {
  ReversibilityBadge,
  RiskBadge,
  StepStatusBadge,
  WorkflowStatusBadge,
} from '@/components/status-badges';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { useToast } from '@/components/ui/toaster';
import { useAegisMock } from '@/lib/mock-store';
import { cn, formatDateTime, formatDuration } from '@/lib/utils';
import { mockApiService } from '@/services/mock-api';

export default function WorkflowDetailsPage() {
  const params = useParams<{ id: string }>();
  const router = useRouter();
  const { workflows, retryFailedStep, triggerRollback } = useAegisMock();
  const { toast } = useToast();

  const workflow = workflows.find((w) => w.id === params.id);
  const [selectedStepId, setSelectedStepId] = useState<string | null>(null);
  const [logFilter, setLogFilter] = useState<'ALL' | LogLevel>('ALL');
  const [rollbackOpen, setRollbackOpen] = useState(false);
  const [retryTargetId, setRetryTargetId] = useState<string | null>(null);
  const [actionLoading, setActionLoading] = useState(false);

  const isPersistedUuid =
    typeof params.id === 'string' &&
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(params.id);

  if (isPersistedUuid) {
    return <LiveWorkflowDetail workflowId={params.id} />;
  }

  if (!workflow) {
    return (
      <AppShell title="Workflow Not Found">
        <EmptyState
          title={`Workflow "${params.id}" was not found`}
          description="It may have been reset or cleared from the local mock store."
          actionLabel="View Execution History"
          onAction={() => router.push('/history')}
        />
      </AppShell>
    );
  }

  const activeStep = workflow.steps.find((s) => s.id === selectedStepId) ?? workflow.steps[0];
  const failedStep = workflow.steps.find((s) => s.status === StepStatus.FAILED);
  const canRollback =
    workflow.steps.some((s) => s.status === StepStatus.COMPLETED) &&
    workflow.status !== WorkflowStatus.ROLLED_BACK;
  const filteredLogs =
    logFilter === 'ALL' ? workflow.logs : workflow.logs.filter((l) => l.level === logFilter);

  const handleConfirmRollback = async () => {
    setActionLoading(true);
    const res = await mockApiService.submitSensitiveAction(`Saga rollback ${workflow.id}`);
    setActionLoading(false);
    setRollbackOpen(false);
    if (res.error) {
      toast({ variant: 'error', title: 'Rollback failed (Mock)', description: res.error.message });
      return;
    }
    triggerRollback(workflow.id);
    toast({
      variant: 'simulated',
      title: 'Simulated rollback recorded',
      description: 'No external payment refund was issued. Local mock timeline updated only.',
    });
  };

  const handleConfirmRetry = async () => {
    if (!retryTargetId) return;
    setActionLoading(true);
    const res = await mockApiService.submitSensitiveAction(`Retry step ${retryTargetId}`);
    setActionLoading(false);
    const target = retryTargetId;
    setRetryTargetId(null);
    if (res.error) {
      toast({ variant: 'error', title: 'Retry failed (Mock)', description: res.error.message });
      return;
    }
    retryFailedStep(workflow.id, target);
    toast({
      variant: 'simulated',
      title: 'Simulated retry recorded',
      description: 'Mock checkpoint reconciled locally. No external tool call occurred.',
    });
  };

  const stepIcon = (status: StepStatus) => {
    switch (status) {
      case StepStatus.COMPLETED:
        return <CheckCircle2 className="h-4 w-4 text-emerald-400" />;
      case StepStatus.AWAITING_APPROVAL:
        return <Clock className="h-4 w-4 text-amber-400" />;
      case StepStatus.RUNNING:
        return <Loader2 className="h-4 w-4 animate-spin text-cyan-400" />;
      case StepStatus.FAILED:
        return <XCircle className="h-4 w-4 text-rose-400" />;
      case StepStatus.COMPENSATED:
        return <RotateCcw className="h-4 w-4 text-violet-400" />;
      default:
        return <Clock className="h-4 w-4 text-slate-500" />;
    }
  };

  return (
    <AppShell
      title="Workflow Details"
      subtitle={`${workflow.traceId} · Plan Hash ${workflow.planHash}`}
      actions={
        <div className="flex items-center gap-2">
          <Button asChild variant="outline" size="sm">
            <Link href="/history">
              <ArrowLeft className="h-3.5 w-3.5" /> History
            </Link>
          </Button>
          {workflow.status === WorkflowStatus.AWAITING_APPROVAL && (
            <Button asChild size="sm">
              <Link href="/approvals">
                <ShieldCheck className="h-3.5 w-3.5" /> Review Gate
              </Link>
            </Button>
          )}
        </div>
      }
    >
      <div className="mb-4 flex items-center gap-2 rounded-lg border border-cyan-500/20 bg-cyan-500/5 px-3.5 py-2 text-xs text-cyan-200">
        <FlaskConical className="h-3.5 w-3.5 shrink-0 text-cyan-400" />
        <span>
          Retry and rollback controls operate strictly on simulated mock state until backend APIs
          are connected.
        </span>
      </div>

      {/* Header Summary Card */}
      <Card className="mb-6">
        <CardContent className="flex flex-col justify-between gap-4 p-5 lg:flex-row lg:items-center">
          <div className="space-y-2">
            <div className="flex flex-wrap items-center gap-2">
              <WorkflowStatusBadge status={workflow.status} />
              <RiskBadge level={workflow.riskLevel} score={workflow.maxRiskScore} />
              <Badge variant="neutral">Provider: {workflow.providerMode}</Badge>
              {workflow.requiresManualReview && (
                <Badge variant="rose">
                  <AlertOctagon className="h-3 w-3" /> Manual Review Required
                </Badge>
              )}
            </div>
            <h2 className="text-lg font-bold text-white">{workflow.title}</h2>
            <p className="max-w-3xl text-xs text-slate-400">&ldquo;{workflow.userPrompt}&rdquo;</p>
            <div className="flex flex-wrap gap-x-5 gap-y-1 text-[11px] text-slate-500">
              <span>Requested by {workflow.requestedBy}</span>
              <span>Created {formatDateTime(workflow.createdAt)}</span>
              <span>Duration {formatDuration(workflow.startedAt, workflow.completedAt)}</span>
            </div>
          </div>

          <div className="flex shrink-0 flex-wrap gap-2">
            {failedStep && (
              <Button variant="secondary" size="sm" onClick={() => setRetryTargetId(failedStep.id)}>
                <RotateCcw className="h-3.5 w-3.5 text-cyan-300" /> Retry Failed Step (Mock)
              </Button>
            )}
            {canRollback && (
              <Button variant="destructive" size="sm" onClick={() => setRollbackOpen(true)}>
                <RotateCcw className="h-3.5 w-3.5" /> Trigger Rollback (Mock)
              </Button>
            )}
          </div>
        </CardContent>
      </Card>

      {/* Main Split: Execution Timeline + Inspector Tabs */}
      <div className="grid gap-5 lg:grid-cols-12">
        <Card className="lg:col-span-5">
          <CardHeader>
            <CardTitle>Execution Timeline</CardTitle>
            <CardDescription>
              Select a step to inspect checkpoints, errors, and payload
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-0">
            {workflow.steps.map((step, index) => {
              const isSelected = activeStep?.id === step.id;
              const isLast = index === workflow.steps.length - 1;
              return (
                <div key={step.id} className="relative flex gap-3 pb-4">
                  {!isLast && (
                    <div className="absolute left-[15px] top-8 bottom-0 w-px bg-slate-800" />
                  )}
                  <div className="relative z-10 flex h-8 w-8 shrink-0 items-center justify-center rounded-full border border-slate-700 bg-[#090e1c]">
                    {stepIcon(step.status)}
                  </div>
                  <button
                    type="button"
                    onClick={() => setSelectedStepId(step.id)}
                    className={cn(
                      'flex-1 rounded-xl border p-3.5 text-left transition cursor-pointer',
                      isSelected
                        ? 'border-blue-500/50 bg-blue-500/10'
                        : 'border-slate-800/80 bg-[#090e1c]/70 hover:border-slate-700',
                    )}
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="font-mono text-xs font-semibold text-white">
                        {step.sequenceNo}. {step.toolName}
                      </span>
                      <StepStatusBadge status={step.status} />
                    </div>
                    <p className="mt-1.5 text-xs text-slate-400">{step.description}</p>
                    <div className="mt-2.5 flex flex-wrap items-center gap-1.5">
                      <RiskBadge level={step.riskLevel} score={step.riskScore} />
                      <ReversibilityBadge value={step.reversibility} />
                      <span className="text-[10px] text-slate-500">
                        Attempts {step.attemptCount}/{step.maxAttempts}
                      </span>
                    </div>
                  </button>
                </div>
              );
            })}
          </CardContent>
        </Card>

        <Card className="lg:col-span-7">
          <CardHeader className="pb-2">
            <CardTitle className="flex flex-wrap items-center justify-between gap-2">
              <span className="font-mono text-sm text-cyan-300">
                {activeStep ? `${activeStep.stepKey} · ${activeStep.toolName}` : 'Inspector'}
              </span>
              {activeStep && (
                <span className="inline-flex items-center gap-1 font-mono text-[10px] text-slate-500">
                  <Fingerprint className="h-3 w-3" /> {activeStep.idempotencyKey}
                </span>
              )}
            </CardTitle>
          </CardHeader>
          <CardContent>
            <Tabs defaultValue="checkpoints">
              <TabsList className="w-full justify-start overflow-x-auto">
                <TabsTrigger value="checkpoints">
                  <DatabaseBackup className="h-3.5 w-3.5" /> Checkpoints (
                  {activeStep?.checkpoints.length ?? 0})
                </TabsTrigger>
                <TabsTrigger value="errors">
                  <AlertOctagon className="h-3.5 w-3.5" /> Errors &amp; Recovery
                </TabsTrigger>
                <TabsTrigger value="undo">
                  <RotateCcw className="h-3.5 w-3.5" /> Undo Availability
                </TabsTrigger>
                <TabsTrigger value="payload">Payload</TabsTrigger>
                <TabsTrigger value="logs">
                  <Terminal className="h-3.5 w-3.5" /> Logs ({workflow.logs.length})
                </TabsTrigger>
              </TabsList>

              <TabsContent value="checkpoints" className="space-y-3">
                {!activeStep || activeStep.checkpoints.length === 0 ? (
                  <p className="rounded-lg border border-slate-800 bg-[#090e1c] p-6 text-center text-xs text-slate-500">
                    No write-ahead checkpoints recorded for this step yet.
                  </p>
                ) : (
                  activeStep.checkpoints.map((cp) => (
                    <div
                      key={cp.seq}
                      className="rounded-lg border border-slate-800 bg-[#090e1c] p-3.5"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <Badge variant="violet">
                          #{cp.seq} · {cp.phase}
                        </Badge>
                        <span className="text-[10px] text-slate-500">
                          {formatDateTime(cp.timestamp)}
                        </span>
                      </div>
                      <p className="mt-2 font-mono text-[10px] text-slate-400">
                        stateHash: {cp.stateHash}
                        {cp.externalRefId ? ` · ref: ${cp.externalRefId}` : ''}
                      </p>
                      <pre className="mt-2 overflow-x-auto rounded bg-slate-950/70 p-2.5 font-mono text-[11px] text-cyan-200">
                        {JSON.stringify(cp.snapshot, null, 2)}
                      </pre>
                    </div>
                  ))
                )}
              </TabsContent>

              <TabsContent value="errors" className="space-y-3">
                {activeStep?.error ? (
                  <div className="rounded-xl border border-rose-500/35 bg-rose-500/10 p-4">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <Badge variant="rose">{activeStep.error.errorClass}</Badge>
                      <span className="font-mono text-[11px] text-rose-300">
                        {activeStep.error.code}
                      </span>
                    </div>
                    <p className="mt-2 text-xs text-rose-100">{activeStep.error.message}</p>
                    {activeStep.error.reconciliationNote && (
                      <p className="mt-2 text-[11px] text-rose-200/80">
                        Recovery Note: {activeStep.error.reconciliationNote}
                      </p>
                    )}
                    <div className="mt-3">
                      <Button
                        size="sm"
                        variant="secondary"
                        onClick={() => setRetryTargetId(activeStep.id)}
                      >
                        <RotateCcw className="h-3.5 w-3.5 text-cyan-300" /> Retry &amp; Reconcile
                        (Mock)
                      </Button>
                    </div>
                  </div>
                ) : (
                  <div className="rounded-lg border border-emerald-500/20 bg-emerald-500/5 p-4 text-xs text-emerald-200">
                    No active errors on this step.
                  </div>
                )}

                {activeStep?.compensation && (
                  <div className="rounded-xl border border-violet-500/30 bg-violet-500/10 p-4">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="text-xs font-semibold text-violet-200">
                        Compensation Strategy
                      </span>
                      <Badge variant="violet">{activeStep.compensation.strategy}</Badge>
                    </div>
                    <p className="mt-1.5 text-xs text-slate-300">{activeStep.compensation.note}</p>
                    <p className="mt-1.5 font-mono text-[10px] text-violet-300">
                      Status: {activeStep.compensation.status}
                      {activeStep.compensation.toolName
                        ? ` · Tool: ${activeStep.compensation.toolName}`
                        : ''}
                    </p>
                  </div>
                )}
              </TabsContent>

              <TabsContent value="undo" className="space-y-3">
                <p className="rounded-lg border border-slate-800 bg-[#090e1c] p-3 text-xs text-slate-300">
                  AEGIS explicitly distinguishes <strong>internal database rollbacks</strong> from{' '}
                  <strong>external compensating transactions</strong>. Irreversible actions (such as
                  sent emails or settled bank refunds) are never reported as truly undone.
                </p>
                {workflow.steps.map((step) => {
                  const isDbRollback =
                    step.toolName === 'order.update_status' ||
                    step.toolName === 'updateOrderStatus' ||
                    step.toolName === 'ticket.create' ||
                    step.toolName === 'payment.create_link';
                  const isExternalComp =
                    step.toolName === 'payment.charge' ||
                    step.toolName === 'email.send' ||
                    step.toolName === 'sendEmail';
                  const needsApproval =
                    step.toolName === 'payment.charge' ||
                    step.toolName === 'email.send' ||
                    step.toolName === 'sendEmail' ||
                    step.toolName === 'updateCustomerDetails';

                  return (
                    <div
                      key={step.id}
                      className="rounded-lg border border-slate-800/80 bg-[#090e1c]/80 p-3.5 text-xs"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="font-mono font-semibold text-white">
                          {step.sequenceNo}. {step.toolName}
                        </span>
                        <div className="flex flex-wrap items-center gap-1.5">
                          {isDbRollback ? (
                            <Badge variant="emerald">DB Rollback Available</Badge>
                          ) : isExternalComp ? (
                            <Badge variant="violet">External Compensation Only</Badge>
                          ) : step.toolName.includes('refund') ? (
                            <Badge variant="rose">Irreversible (Manual Remediation)</Badge>
                          ) : (
                            <Badge variant="neutral">Read-Only / No Undo Needed</Badge>
                          )}
                          {needsApproval && <Badge variant="amber">Approval Required</Badge>}
                        </div>
                      </div>
                      <p className="mt-1.5 text-[11px] text-slate-400">
                        {isDbRollback
                          ? 'Previous record state can be restored directly in the database.'
                          : step.toolName.includes('email')
                            ? 'Original email cannot be recalled. Compensation sends a follow-up correction notice after approval.'
                            : step.toolName.includes('charge')
                              ? 'Original charge record remains; compensation issues a separate reverse refund transaction after approval.'
                              : step.toolName.includes('refund')
                                ? 'Bank refunds cannot be instantaneously undone; flagged for manual ops review.'
                                : 'No external side effect to compensate.'}
                      </p>
                    </div>
                  );
                })}
              </TabsContent>

              <TabsContent value="payload" className="space-y-3">
                <div className="rounded-lg border border-slate-800 bg-[#090e1c] p-3.5">
                  <p className="mb-2 text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                    Input Payload (Redacted)
                  </p>
                  <pre className="overflow-x-auto font-mono text-[11px] text-blue-200">
                    {JSON.stringify(activeStep?.inputPayload ?? {}, null, 2)}
                  </pre>
                </div>
                {activeStep?.outputPayload && (
                  <div className="rounded-lg border border-slate-800 bg-[#090e1c] p-3.5">
                    <p className="mb-2 text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                      Output Payload
                    </p>
                    <pre className="overflow-x-auto font-mono text-[11px] text-emerald-200">
                      {JSON.stringify(activeStep.outputPayload, null, 2)}
                    </pre>
                  </div>
                )}
              </TabsContent>

              <TabsContent value="logs" className="space-y-3">
                <div className="flex flex-wrap gap-1.5">
                  {(['ALL', LogLevel.INFO, LogLevel.WARN, LogLevel.ERROR] as const).map((lvl) => (
                    <button
                      key={lvl}
                      type="button"
                      onClick={() => setLogFilter(lvl)}
                      className={cn(
                        'rounded-md border px-2.5 py-1 text-[11px] font-medium transition cursor-pointer',
                        logFilter === lvl
                          ? 'border-blue-500/40 bg-blue-500/15 text-blue-200'
                          : 'border-slate-800 text-slate-400 hover:text-white',
                      )}
                    >
                      {lvl}
                    </button>
                  ))}
                </div>
                {filteredLogs.length === 0 ? (
                  <p className="rounded-lg border border-slate-800 bg-[#050811] p-5 text-center text-xs text-slate-500">
                    No logs match the selected level filter.
                  </p>
                ) : (
                  <div className="max-h-[300px] space-y-2 overflow-y-auto rounded-lg border border-slate-800 bg-[#050811] p-3 font-mono text-[11px]">
                    {filteredLogs.map((log) => (
                      <div key={log.id} className="leading-relaxed">
                        <span className="text-slate-600">{formatDateTime(log.timestamp)}</span>{' '}
                        <span
                          className={cn(
                            log.level === LogLevel.ERROR
                              ? 'text-rose-400'
                              : log.level === LogLevel.WARN
                                ? 'text-amber-300'
                                : 'text-cyan-300',
                          )}
                        >
                          [{log.level}]
                        </span>{' '}
                        <span className="text-violet-300">[{log.source}]</span>{' '}
                        <span className="text-slate-200">{log.message}</span>
                      </div>
                    ))}
                  </div>
                )}
              </TabsContent>
            </Tabs>
          </CardContent>
        </Card>
      </div>

      {/* Typed confirmation required for rollback */}
      <ConfirmModal
        open={rollbackOpen}
        onOpenChange={setRollbackOpen}
        title="Trigger Saga Rollback?"
        description="AEGIS will walk completed steps in reverse order and record compensating actions where reversible."
        impactNotes={[
          'Reversible steps will be marked COMPENSATED in the mock timeline.',
          'Non-reversible steps (e.g., emails) will be flagged SKIPPED_NON_REVERSIBLE for manual review.',
          'No live refund or external API call is executed in mock mode.',
        ]}
        requireText="ROLLBACK"
        confirmLabel="Confirm Rollback (Mock)"
        variant="danger"
        loading={actionLoading}
        onConfirm={handleConfirmRollback}
      />

      {/* Confirmation for retrying failed step */}
      <ConfirmModal
        open={retryTargetId !== null}
        onOpenChange={(open) => !open && setRetryTargetId(null)}
        title="Retry Failed Step?"
        description="In production, AEGIS runs verifyStatus(idempotencyKey) reconciliation before re-executing any side effect."
        impactNotes={[
          'Idempotency key prevents duplicate external mutations.',
          'In mock mode, this only updates local step status and checkpoint history.',
        ]}
        confirmLabel="Simulate Retry"
        variant="warning"
        loading={actionLoading}
        onConfirm={handleConfirmRetry}
      />
    </AppShell>
  );
}
