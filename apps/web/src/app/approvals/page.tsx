'use client';

import React, { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { ApprovalStatus } from '@aegis/shared';
import {
  CheckCircle2,
  Clock,
  ExternalLink,
  FlaskConical,
  KeyRound,
  LogOut,
  RefreshCw,
  Server,
  ShieldAlert,
  ShieldCheck,
  Users,
  XCircle,
} from 'lucide-react';
import { ApprovalDialog } from '@/components/approvals/approval-dialog';
import { useAuth } from '@/components/auth/auth-provider';
import { EmptyState, ErrorState, LoadingState } from '@/components/feedback/state-views';
import { AppShell } from '@/components/layout/app-shell';
import { ApprovalStatusBadge, RiskBadge } from '@/components/status-badges';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { FormField } from '@/components/ui/form-field';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Textarea } from '@/components/ui/textarea';
import { useToast } from '@/components/ui/toaster';
import type { MockApproval } from '@/lib/mock-data';
import { useAegisMock } from '@/lib/mock-store';
import { formatDateTime } from '@/lib/utils';
import {
  approvalApi,
  type BackendApprovalRecord,
  type BackendSession,
} from '@/services/approval-api';
import { mockApiService } from '@/services/mock-api';

const DEMO_ACCOUNTS = [
  { label: 'Approver (Ananya)', email: 'approver@aegis-demo.local' },
  { label: 'Admin (Siddharth)', email: 'admin@aegis-demo.local' },
  { label: 'Operator (Rohan — test 403)', email: 'operator@aegis-demo.local' },
];

export default function ApprovalsPage() {
  const { approvals: mockApprovals, decideApproval: decideMockApproval } = useAegisMock();
  const { token: authToken, user: authUser, login: authLogin } = useAuth();
  const { toast } = useToast();

  // Live backend connection state (automatically synced with AuthProvider!)
  const [session, setSession] = useState<BackendSession | null>(null);
  const [backendApprovals, setBackendApprovals] = useState<BackendApprovalRecord[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  // Live backend decision dialog
  const [backendSelected, setBackendSelected] = useState<{
    approval: BackendApprovalRecord;
    decision: 'APPROVE' | 'REJECT';
  } | null>(null);
  const [backendNote, setBackendNote] = useState('');
  const [backendNoteError, setBackendNoteError] = useState<string | null>(null);

  // Fallback local mock dialog
  const [mockSelected, setMockSelected] = useState<{
    approval: MockApproval;
    decision: 'APPROVE' | 'REJECT';
  } | null>(null);

  const fetchBackendApprovals = useCallback(async (token: string) => {
    setLoading(true);
    setError(null);
    try {
      const items = await approvalApi.list(token);
      setBackendApprovals(items);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to fetch backend approvals.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (authToken && authUser) {
      setSession({ accessToken: authToken, user: authUser });
      void fetchBackendApprovals(authToken);
    }
  }, [authToken, authUser, fetchBackendApprovals]);

  const handleConnectDemo = async (email: string) => {
    setLoading(true);
    setError(null);
    try {
      const signedIn = await authLogin(email, 'AegisDemo!2026');
      const savedToken = window.localStorage.getItem('aegis_backend_token') ?? '';
      const nextSession: BackendSession = { accessToken: savedToken, user: signedIn };
      setSession(nextSession);
      const items = await approvalApi.list(savedToken);
      setBackendApprovals(items);
      toast({
        variant: 'info',
        title: `Connected as ${nextSession.user.name} (${nextSession.user.role})`,
        description: 'Approval Centre is now backed by the live Express Approval Engine.',
      });
    } catch (err) {
      const msg =
        err instanceof Error
          ? err.message
          : 'Could not reach backend API. Start it with npm run dev:api.';
      setError(msg);
      toast({ variant: 'error', title: 'Backend connection failed', description: msg });
    } finally {
      setLoading(false);
    }
  };

  const handleExpireSweep = async () => {
    if (!session) return;
    setLoading(true);
    try {
      const sweep = await approvalApi.expireSweep(session.accessToken);
      await fetchBackendApprovals(session.accessToken);
      toast({
        variant: 'info',
        title: 'Expiry sweep completed',
        description: `${sweep.expiredCount} stale approval(s) transitioned to EXPIRED.`,
      });
    } catch (err) {
      toast({
        variant: 'error',
        title: 'Expiry sweep failed',
        description: err instanceof Error ? err.message : 'Unexpected error',
      });
    } finally {
      setLoading(false);
    }
  };

  const handleBackendDecision = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!session || !backendSelected) return;

    if (backendSelected.decision === 'REJECT' && backendNote.trim().length < 8) {
      setBackendNoteError('Rejection reason must be at least 8 characters.');
      return;
    }

    setBackendNoteError(null);
    setSubmitting(true);
    try {
      const res = await approvalApi.decide(session.accessToken, backendSelected.approval.id, {
        decision: backendSelected.decision,
        note: backendNote.trim() || undefined,
        expectedVersion: backendSelected.approval.version,
        planHash: backendSelected.approval.planHash,
        actionPayloadHash: backendSelected.approval.actionPayloadHash,
      });

      await fetchBackendApprovals(session.accessToken);
      setBackendSelected(null);
      setBackendNote('');

      if (backendSelected.decision === 'REJECT') {
        toast({
          variant: 'warning',
          title: 'Rejected & Workflow Terminated',
          description: `Backend status: ${res.workflowStatus ?? 'REJECTED'}. Audit trail updated.`,
        });
      } else if (!res.quorumReached) {
        toast({
          variant: 'info',
          title: `Vote Recorded (${res.approval.votes.length}/${res.approval.requiredApprovals})`,
          description: 'Dual approval required — switch to a second approver to reach quorum.',
        });
      } else {
        toast({
          variant: 'success',
          title: 'Approved & Revalidated by Backend',
          description: `Revalidated: ${res.revalidated ? 'YES' : 'NO'}. Workflow status: ${res.workflowStatus}.`,
        });
      }
    } catch (err) {
      toast({
        variant: 'error',
        title: 'Backend rejected approval decision',
        description: err instanceof Error ? err.message : 'Unexpected backend error.',
      });
    } finally {
      setSubmitting(false);
    }
  };

  const handleMockDecisionSubmit = async (
    approval: MockApproval,
    decision: 'APPROVE' | 'REJECT',
    note: string,
  ) => {
    setSubmitting(true);
    const res = await mockApiService.submitSensitiveAction(
      `${decision} ${approval.toolName} (${approval.id})`,
    );
    setSubmitting(false);
    if (res.error) {
      toast({ variant: 'error', title: 'Mock action failed', description: res.error.message });
      return;
    }
    decideMockApproval(approval.id, decision, note);
    setMockSelected(null);
    toast({
      variant: decision === 'APPROVE' ? 'simulated' : 'warning',
      title:
        decision === 'APPROVE'
          ? 'Mock approval recorded — NOT executed'
          : 'Mock rejection recorded',
      description: 'Connect to the live Express backend above for real hash-bound approvals.',
    });
  };

  const isLive = session !== null;
  const livePending = backendApprovals.filter((a) => a.status === ApprovalStatus.PENDING);
  const liveHistory = backendApprovals.filter((a) => a.status !== ApprovalStatus.PENDING);
  const mockPending = mockApprovals.filter((a) => a.status === ApprovalStatus.PENDING);
  const mockHistory = mockApprovals.filter((a) => a.status !== ApprovalStatus.PENDING);

  return (
    <AppShell
      title="Approval Centre"
      subtitle="Backend-verified human-in-the-loop review gates with payload hash binding."
      actions={
        isLive ? (
          <div className="flex items-center gap-2">
            <Button
              variant="ghost"
              size="sm"
              onClick={() => void handleExpireSweep()}
              disabled={loading}
            >
              Sweep Expired
            </Button>
            <Button
              variant="secondary"
              size="sm"
              onClick={() => void fetchBackendApprovals(session.accessToken)}
              disabled={loading}
            >
              <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
              Refresh
            </Button>
            <Button
              variant="outline"
              size="sm"
              onClick={() => {
                setSession(null);
                setBackendApprovals([]);
              }}
            >
              <LogOut className="h-3.5 w-3.5" /> Disconnect
            </Button>
          </div>
        ) : undefined
      }
    >
      {/* Live Backend Connection Bar */}
      <Card
        className={`mb-5 ${isLive ? 'border-emerald-500/30 bg-emerald-500/5' : 'border-cyan-500/25 bg-cyan-500/5'}`}
      >
        <CardContent className="flex flex-col justify-between gap-3 p-4 lg:flex-row lg:items-center">
          <div className="flex items-start gap-2.5 text-xs">
            {isLive ? (
              <Server className="mt-0.5 h-4 w-4 shrink-0 text-emerald-400" />
            ) : (
              <FlaskConical className="mt-0.5 h-4 w-4 shrink-0 text-cyan-400" />
            )}
            <div>
              {isLive ? (
                <p className="text-emerald-200">
                  <strong>Live Backend Connected:</strong> Signed in as{' '}
                  <span className="font-semibold">{session.user.name}</span> ({session.user.role}).
                  Every approval verifies <span className="font-mono">planHash</span>,{' '}
                  <span className="font-mono">actionPayloadHash</span>, version, and quorum on the
                  server.
                </p>
              ) : (
                <p className="text-cyan-200">
                  <strong>Showing Local Mock Preview:</strong> Connect to the Express backend to
                  test real RBAC, dual-approval quorum, hash binding, expiry sweeping, and audit
                  logging.
                </p>
              )}
            </div>
          </div>

          <div className="flex shrink-0 flex-wrap gap-2">
            {DEMO_ACCOUNTS.map((acct) => (
              <Button
                key={acct.email}
                variant={session?.user.email === acct.email ? 'default' : 'secondary'}
                size="sm"
                disabled={loading}
                onClick={() => void handleConnectDemo(acct.email)}
              >
                <KeyRound className="h-3 w-3" /> {acct.label}
              </Button>
            ))}
          </div>
        </CardContent>
      </Card>

      {error ? (
        <ErrorState
          title="Backend Approval Engine Error"
          message={error}
          onRetry={() =>
            session ? void fetchBackendApprovals(session.accessToken) : setError(null)
          }
          retryLabel={session ? 'Retry Fetch' : 'Dismiss'}
        />
      ) : loading ? (
        <LoadingState label="Loading approval records..." rows={2} />
      ) : isLive ? (
        <Tabs defaultValue="pending">
          <TabsList>
            <TabsTrigger value="pending">
              <Clock className="h-3.5 w-3.5" /> Pending ({livePending.length})
            </TabsTrigger>
            <TabsTrigger value="history">
              <ShieldCheck className="h-3.5 w-3.5" /> Approval History ({liveHistory.length})
            </TabsTrigger>
          </TabsList>

          <TabsContent value="pending" className="space-y-4">
            {livePending.length === 0 ? (
              <EmptyState
                icon={CheckCircle2}
                title="No pending backend approvals"
                description="All approval gates in the live Express Approval Engine are resolved."
              />
            ) : (
              livePending.map((item) => (
                <Card key={item.id} className="border-amber-500/30">
                  <CardHeader className="pb-3">
                    <div className="flex flex-col justify-between gap-3 sm:flex-row sm:items-start">
                      <div>
                        <div className="flex flex-wrap items-center gap-2">
                          <RiskBadge level={item.riskLevel} score={item.riskScore} />
                          <Badge variant="violet">
                            <Users className="h-3 w-3" /> Votes {item.votes.length}/
                            {item.requiredApprovals}
                          </Badge>
                          <Badge variant="neutral">v{item.version}</Badge>
                        </div>
                        <CardTitle className="mt-2.5 text-base text-white">
                          {item.toolName} · {item.workflowId}
                        </CardTitle>
                        <CardDescription className="mt-1">
                          Requested by{' '}
                          <span className="text-slate-200">{item.requestedByName}</span> · Expires{' '}
                          {formatDateTime(item.expiresAt)}
                        </CardDescription>
                      </div>
                      <Badge variant="emerald">Live Backend Record</Badge>
                    </div>
                  </CardHeader>

                  <CardContent className="space-y-4">
                    <p className="rounded-lg border border-slate-800 bg-[#090e1c] p-3 text-xs text-slate-200">
                      {item.reason}
                    </p>

                    <div className="rounded-lg border border-slate-800/80 bg-[#090e1c]/60 p-3 font-mono text-[10px] text-slate-400">
                      <p className="truncate">planHash: {item.planHash}</p>
                      <p className="mt-1 truncate text-cyan-300">
                        actionPayloadHash: {item.actionPayloadHash}
                      </p>
                    </div>

                    <div className="grid gap-4 lg:grid-cols-2">
                      <div className="rounded-lg border border-slate-800/80 bg-[#090e1c]/60 p-3">
                        <p className="mb-2 flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                          <ShieldAlert className="h-3.5 w-3.5 text-amber-400" /> Why Approval Is
                          Required
                        </p>
                        <ul className="space-y-1.5 text-xs">
                          {item.triggeredRules.map((rule) => (
                            <li key={rule.ruleId} className="text-slate-300">
                              <span className="font-mono text-[11px] text-amber-300">
                                {rule.ruleId}
                              </span>{' '}
                              — {rule.reason}
                            </li>
                          ))}
                        </ul>
                      </div>

                      <div className="rounded-lg border border-slate-800/80 bg-[#090e1c]/60 p-3">
                        <p className="mb-2 text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                          Immutable Action Payload
                        </p>
                        <pre className="overflow-x-auto font-mono text-[11px] text-cyan-200">
                          {JSON.stringify(item.payloadPreview, null, 2)}
                        </pre>
                      </div>
                    </div>

                    {item.votes.length > 0 && (
                      <div className="rounded-lg border border-violet-500/25 bg-violet-500/5 p-3 text-xs">
                        <p className="font-semibold text-violet-200">Votes Recorded</p>
                        <ul className="mt-1.5 space-y-1 text-slate-300">
                          {item.votes.map((v) => (
                            <li key={v.voterId}>
                              <span className="font-medium text-white">{v.voterName}</span> (
                              {v.voterRole}) — {v.decision} at {formatDateTime(v.decidedAt)}
                            </li>
                          ))}
                        </ul>
                      </div>
                    )}

                    <div className="flex flex-wrap items-center justify-end gap-2.5 border-t border-slate-800/80 pt-3">
                      {session && session.user.role !== 'ADMIN' && session.user.role !== 'APPROVER' && (
                        <span className="mr-auto text-[11px] text-amber-300">
                          Read-only for {session.user.role} — switch to APPROVER or ADMIN to decide.
                        </span>
                      )}
                      <Button
                        variant="destructive"
                        size="sm"
                        disabled={
                          Boolean(
                            session &&
                              session.user.role !== 'ADMIN' &&
                              session.user.role !== 'APPROVER',
                          )
                        }
                        onClick={() => {
                          setBackendSelected({ approval: item, decision: 'REJECT' });
                          setBackendNote('');
                          setBackendNoteError(null);
                        }}
                      >
                        <XCircle className="h-4 w-4" /> Reject &amp; Terminate
                      </Button>
                      <Button
                        variant="success"
                        size="sm"
                        disabled={
                          Boolean(
                            session &&
                              session.user.role !== 'ADMIN' &&
                              session.user.role !== 'APPROVER',
                          )
                        }
                        onClick={() => {
                          setBackendSelected({ approval: item, decision: 'APPROVE' });
                          setBackendNote('');
                          setBackendNoteError(null);
                        }}
                      >
                        <CheckCircle2 className="h-4 w-4" /> Approve Action
                      </Button>
                    </div>
                  </CardContent>
                </Card>
              ))
            )}
          </TabsContent>

          <TabsContent value="history">
            {liveHistory.length === 0 ? (
              <EmptyState
                title="No decided backend approvals yet"
                description="Approve, reject, or expire an approval gate to see its immutable record."
              />
            ) : (
              <Card>
                <CardContent className="overflow-x-auto p-0 sm:p-5">
                  <table className="w-full min-w-[720px] text-left text-xs">
                    <thead>
                      <tr className="border-b border-slate-800/80 text-slate-500">
                        <th className="p-3 font-medium">Tool / Workflow</th>
                        <th className="p-3 font-medium">Risk</th>
                        <th className="p-3 font-medium">Status</th>
                        <th className="p-3 font-medium">Approver</th>
                        <th className="p-3 font-medium">Revalidated</th>
                        <th className="p-3 text-right font-medium">Decided</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-800/60">
                      {liveHistory.map((item) => (
                        <tr key={item.id} className="hover:bg-slate-800/25">
                          <td className="p-3">
                            <p className="font-mono text-slate-100">{item.toolName}</p>
                            <p className="text-[10px] text-slate-500">{item.workflowId}</p>
                          </td>
                          <td className="p-3">
                            <RiskBadge level={item.riskLevel} score={item.riskScore} />
                          </td>
                          <td className="p-3">
                            <ApprovalStatusBadge status={item.status} />
                          </td>
                          <td className="p-3 text-slate-300">{item.decidedByName ?? '—'}</td>
                          <td className="p-3 font-mono text-[11px] text-emerald-300">
                            {item.revalidatedAt ? 'YES' : '—'}
                          </td>
                          <td className="p-3 text-right text-slate-400">
                            {item.decidedAt ? formatDateTime(item.decidedAt) : '—'}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </CardContent>
              </Card>
            )}
          </TabsContent>
        </Tabs>
      ) : (
        /* Local Mock Preview fallback when disconnected */
        <Tabs defaultValue="pending">
          <TabsList>
            <TabsTrigger value="pending">
              <Clock className="h-3.5 w-3.5" /> Pending Mock ({mockPending.length})
            </TabsTrigger>
            <TabsTrigger value="history">
              <ShieldCheck className="h-3.5 w-3.5" /> Mock History ({mockHistory.length})
            </TabsTrigger>
          </TabsList>

          <TabsContent value="pending" className="space-y-4">
            {mockPending.map((item) => (
              <Card key={item.id} className="border-amber-500/20">
                <CardHeader className="pb-3">
                  <div className="flex items-start justify-between gap-3">
                    <div>
                      <RiskBadge level={item.riskLevel} score={item.riskScore} />
                      <CardTitle className="mt-2 text-base text-white">
                        {item.workflowTitle}
                      </CardTitle>
                      <CardDescription className="mt-1">
                        {item.toolName} · Requested by {item.requestedBy}
                      </CardDescription>
                    </div>
                    <Button asChild variant="ghost" size="sm">
                      <Link href={`/workflows/${item.workflowId}`}>
                        Inspect <ExternalLink className="h-3.5 w-3.5" />
                      </Link>
                    </Button>
                  </div>
                </CardHeader>
                <CardContent className="space-y-3">
                  <p className="text-xs text-slate-300">{item.humanSummary}</p>
                  <div className="flex justify-end gap-2">
                    <Button
                      variant="destructive"
                      size="sm"
                      onClick={() => setMockSelected({ approval: item, decision: 'REJECT' })}
                    >
                      Reject (Mock)
                    </Button>
                    <Button
                      variant="secondary"
                      size="sm"
                      onClick={() => setMockSelected({ approval: item, decision: 'APPROVE' })}
                    >
                      Record Approval (Mock)
                    </Button>
                  </div>
                </CardContent>
              </Card>
            ))}
          </TabsContent>

          <TabsContent value="history">
            <Card>
              <CardContent className="space-y-2 p-5">
                {mockHistory.map((item) => (
                  <div
                    key={item.id}
                    className="flex items-center justify-between rounded-lg border border-slate-800 bg-[#090e1c] p-3 text-xs"
                  >
                    <span className="text-slate-200">{item.workflowTitle}</span>
                    <ApprovalStatusBadge status={item.status} />
                  </div>
                ))}
              </CardContent>
            </Card>
          </TabsContent>
        </Tabs>
      )}

      {/* Live Backend Decision Dialog */}
      <Dialog
        open={backendSelected !== null}
        onOpenChange={(open) => !open && setBackendSelected(null)}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>
              {backendSelected?.decision === 'REJECT'
                ? 'Reject & Terminate Workflow'
                : 'Verify & Approve Action'}
            </DialogTitle>
            <DialogDescription>
              {backendSelected?.approval.toolName} · Binds to immutable payload hash on server.
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={(e) => void handleBackendDecision(e)} className="space-y-4">
            <div className="rounded-lg border border-slate-800 bg-[#090e1c] p-2.5 font-mono text-[10px] text-cyan-300 break-all">
              actionPayloadHash: {backendSelected?.approval.actionPayloadHash}
            </div>
            <FormField
              id="backend-decision-note"
              label={backendSelected?.decision === 'REJECT' ? 'Rejection Reason' : 'Audit Note'}
              required={backendSelected?.decision === 'REJECT'}
              error={backendNoteError ?? undefined}
            >
              <Textarea
                id="backend-decision-note"
                value={backendNote}
                onChange={(e) => {
                  setBackendNote(e.target.value);
                  setBackendNoteError(null);
                }}
                placeholder={
                  backendSelected?.decision === 'REJECT'
                    ? 'Required (min 8 chars)...'
                    : 'Optional audit note...'
                }
              />
            </FormField>
            <DialogFooter>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={() => setBackendSelected(null)}
              >
                Cancel
              </Button>
              <Button
                type="submit"
                size="sm"
                variant={backendSelected?.decision === 'REJECT' ? 'destructive' : 'success'}
                disabled={submitting}
              >
                {backendSelected?.decision === 'REJECT'
                  ? 'Confirm Rejection'
                  : 'Confirm Backend Approval'}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* Local Mock Fallback Dialog */}
      <ApprovalDialog
        approval={mockSelected?.approval ?? null}
        decision={mockSelected?.decision ?? null}
        loading={submitting}
        onClose={() => setMockSelected(null)}
        onSubmit={handleMockDecisionSubmit}
      />
    </AppShell>
  );
}
