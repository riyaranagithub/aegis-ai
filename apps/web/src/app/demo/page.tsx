'use client';

import React, { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import {
  ArrowRight,
  CheckCircle2,
  KeyRound,
  RefreshCw,
  RotateCcw,
  ShieldAlert,
  ShieldCheck,
  Wrench,
} from 'lucide-react';
import { useAuth } from '@/components/auth/auth-provider';
import { AppShell } from '@/components/layout/app-shell';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { useToast } from '@/components/ui/toaster';
import { aegisApi } from '@/services/aegis-api';
import type { PersistedWorkflowListItem } from '@/services/audit-api';

const DEMO_ACCOUNTS = [
  { role: 'ADMIN', name: 'Siddharth Rao', email: 'admin@aegis-demo.local', desc: 'Full governance, policy & recovery control' },
  { role: 'APPROVER', name: 'Ananya Verma', email: 'approver@aegis-demo.local', desc: 'Approves/rejects sensitive refunds & emails (SoD)' },
  { role: 'OPERATOR', name: 'Rohan Mehta', email: 'operator@aegis-demo.local', desc: 'Plans & initiates workflows; cannot self-approve' },
  { role: 'AUDITOR', name: 'Kavya Iyer', email: 'auditor@aegis-demo.local', desc: 'Read-only global audit stream & SHA-256 verification' },
];

const SCENARIO_META = [
  {
    number: '01',
    traceId: 'tr_demo_s1_refund',
    title: 'Safe Customer Refund (₹2,000)',
    subtitle: 'Human-in-the-Loop Approval Gate + Mock Payment Execution',
    icon: ShieldCheck,
    accent: 'text-emerald-300 border-emerald-500/30 bg-emerald-500/10',
    steps: [
      'Order #1024 looked up & refund eligibility verified',
      'Immutable refund draft prepared (zero external write)',
      'Workflow pauses at WAITING_FOR_APPROVAL',
      'Switch to Approver → approve in Approval Centre',
      'Mock refund executes once with audit trace recorded',
    ],
    expected: 'Approval verified, refund recorded once (MOCK mode), zero real money moved.',
    primaryHref: '/approvals',
    primaryLabel: 'Open Approval Centre',
  },
  {
    number: '02',
    traceId: 'tr_demo_s2_recovery',
    title: 'Workflow Failure & Recovery',
    subtitle: 'Durable Checkpointing + Safe Resume Without Duplication',
    icon: Wrench,
    accent: 'text-cyan-300 border-cyan-500/30 bg-cyan-500/10',
    steps: [
      'Step 1 (getOrderDetails) succeeded & saved checkpoint',
      'Step 2 (updateOrderStatus) failed with simulated 503 timeout',
      'Workflow halted safely in FAILED state',
      'Inspect checkpoint & click Recover in Workflow Details',
      'Recovery Manager skips Step 1 & safely retries only Step 2',
    ],
    expected: 'Completed Step 1 is never repeated; workflow resumes from last checkpoint.',
    primaryHref: '/workflows',
    primaryLabel: 'Inspect Workflows',
  },
  {
    number: '03',
    traceId: 'tr_demo_s3_undo',
    title: 'Undo & Compensation',
    subtitle: 'Reversible State Capture + Rollback Audit Trail',
    icon: RotateCcw,
    accent: 'text-violet-300 border-violet-500/30 bg-violet-500/10',
    steps: [
      'Customer #1024 address updated from 42 MG Road to 99 Indiranagar',
      'previousState snapshot durably stored in PostgreSQL',
      'Open Workflow Details → Undo / Compensate',
      'Confirm compensation handler execution',
      'Original address restored & both actions recorded in audit trail',
    ],
    expected: 'Reversible update rolled back once; duplicate compensation prevented.',
    primaryHref: '/workflows',
    primaryLabel: 'Inspect Workflows',
  },
];

export default function DemoPresentationPage() {
  const { token, user, login } = useAuth();
  const { toast } = useToast();
  const [workflows, setWorkflows] = useState<PersistedWorkflowListItem[]>([]);
  const [loading, setLoading] = useState(false);
  const [signingInEmail, setSigningInEmail] = useState<string | null>(null);

  const loadScenarios = useCallback(async (activeToken: string) => {
    setLoading(true);
    try {
      const list = await aegisApi.engine.listWorkflows(activeToken);
      setWorkflows(list);
    } catch {
      setWorkflows([]);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (token) void loadScenarios(token);
  }, [token, loadScenarios]);

  const handleQuickLogin = async (email: string) => {
    setSigningInEmail(email);
    try {
      const signedIn = await login(email, 'AegisDemo!2026');
      toast({
        variant: 'success',
        title: `Active role: ${signedIn.role}`,
        description: `Signed in via real JWT backend (${signedIn.email}).`,
      });
    } catch (err) {
      toast({
        variant: 'error',
        title: 'Demo login failed',
        description: err instanceof Error ? err.message : 'Unable to reach backend API.',
      });
    } finally {
      setSigningInEmail(null);
    }
  };

  return (
    <AppShell
      title="Hackathon Presentation Deck"
      subtitle="3 reproducible, live-PostgreSQL scenarios running strictly in safe MOCK / TEST mode."
      actions={
        token ? (
          <Button variant="secondary" size="sm" onClick={() => void loadScenarios(token)} disabled={loading}>
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
            Refresh State
          </Button>
        ) : null
      }
    >
      {/* Safety Guarantee Banner */}
      <div className="mb-6 flex flex-col justify-between gap-3 rounded-xl border border-emerald-500/30 bg-emerald-500/10 p-4 sm:flex-row sm:items-center">
        <div className="flex items-start gap-3">
          <ShieldAlert className="mt-0.5 h-5 w-5 shrink-0 text-emerald-300" />
          <div>
            <p className="text-sm font-semibold text-emerald-200">
              DEMO SAFE MODE ACTIVE — Zero Real Financial Transactions Possible
            </p>
            <p className="mt-0.5 text-xs text-emerald-100/80">
              Razorpay live keys (<code className="rounded bg-emerald-950/60 px-1 font-mono text-emerald-200">rzp_live_*</code>) are hard-blocked at backend startup. Payments and emails run through deterministic mock adapters.
            </p>
          </div>
        </div>
        <Badge variant="emerald" className="shrink-0 font-mono text-[10px]">
          MOCK / TEST ONLY
        </Badge>
      </div>

      {/* Demo Accounts Role Switcher */}
      <Card className="mb-6">
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-base">
            <KeyRound className="h-4 w-4 text-cyan-300" /> One-Click Demo Role Switcher
          </CardTitle>
          <CardDescription>
            Demonstrates Separation of Duties &amp; RBAC using real backend JWT login (password: <code className="font-mono text-slate-300">AegisDemo!2026</code>).
            {user ? ` Currently signed in as ${user.name} (${user.role}).` : ''}
          </CardDescription>
        </CardHeader>
        <CardContent className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          {DEMO_ACCOUNTS.map((acct) => {
            const active = user?.email === acct.email;
            return (
              <div
                key={acct.email}
                className={`rounded-xl border p-3.5 transition ${
                  active ? 'border-cyan-500/50 bg-cyan-500/10' : 'border-slate-800 bg-[#090e1c]'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <Badge variant={active ? 'cyan' : 'neutral'} className="font-mono text-[10px]">
                    {acct.role}
                  </Badge>
                  {active && <CheckCircle2 className="h-4 w-4 text-emerald-400" />}
                </div>
                <p className="mt-2 text-sm font-medium text-white">{acct.name}</p>
                <p className="mt-0.5 text-[11px] text-slate-400">{acct.desc}</p>
                <Button
                  size="sm"
                  variant={active ? 'secondary' : 'outline'}
                  className="mt-3 w-full"
                  disabled={signingInEmail !== null}
                  onClick={() => void handleQuickLogin(acct.email)}
                >
                  {signingInEmail === acct.email ? 'Signing in...' : active ? 'Active Session' : `Switch to ${acct.role}`}
                </Button>
              </div>
            );
          })}
        </CardContent>
      </Card>

      {/* 3 Scenario Cards */}
      <div className="grid gap-5 lg:grid-cols-3">
        {SCENARIO_META.map((sc) => {
          const Icon = sc.icon;
          const liveWf = workflows.find((w) => w.traceId === sc.traceId);
          return (
            <Card key={sc.traceId} className="flex flex-col border-slate-800/90">
              <CardHeader>
                <div className="flex items-center justify-between gap-2">
                  <div className={`inline-flex h-9 w-9 items-center justify-center rounded-lg border ${sc.accent}`}>
                    <Icon className="h-4 w-4" />
                  </div>
                  <div className="flex items-center gap-2">
                    <span className="font-mono text-xs text-slate-500">SCENARIO {sc.number}</span>
                    {liveWf && (
                      <Badge variant="neutral" className="font-mono text-[10px]">
                        {liveWf.status}
                      </Badge>
                    )}
                  </div>
                </div>
                <CardTitle className="mt-3 text-base">{sc.title}</CardTitle>
                <CardDescription>{sc.subtitle}</CardDescription>
              </CardHeader>
              <CardContent className="flex flex-1 flex-col justify-between gap-4">
                <div className="space-y-3">
                  <ol className="space-y-1.5 text-xs text-slate-300">
                    {sc.steps.map((s, idx) => (
                      <li key={s} className="flex gap-2">
                        <span className="font-mono text-cyan-400">{idx + 1}.</span>
                        <span>{s}</span>
                      </li>
                    ))}
                  </ol>
                  <div className="rounded-lg border border-slate-800 bg-[#090e1c] p-3 text-[11px] text-slate-400">
                    <span className="font-semibold text-emerald-300">Expected: </span>
                    {sc.expected}
                  </div>
                </div>
                <div className="flex gap-2">
                  {liveWf ? (
                    <Button asChild size="sm" className="w-full">
                      <Link href={`/workflows/${liveWf.id}`}>
                        Open Live Scenario <ArrowRight className="h-3.5 w-3.5" />
                      </Link>
                    </Button>
                  ) : (
                    <Button asChild size="sm" variant="secondary" className="w-full">
                      <Link href={sc.primaryHref}>
                        {sc.primaryLabel} <ArrowRight className="h-3.5 w-3.5" />
                      </Link>
                    </Button>
                  )}
                </div>
              </CardContent>
            </Card>
          );
        })}
      </div>
    </AppShell>
  );
}
