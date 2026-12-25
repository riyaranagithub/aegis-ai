'use client';

import React, { useEffect, useState } from 'react';
import { Bell, LogIn, Mail, Plug, Shield, User, Wallet } from 'lucide-react';
import { useAuth } from '@/components/auth/auth-provider';
import { EmptyState, LoadingState } from '@/components/feedback/state-views';
import { AppShell } from '@/components/layout/app-shell';
import { Badge } from '@/components/ui/badge';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { aegisApi, type ProviderStatusDto, type ToolInfoDto } from '@/services/aegis-api';

export default function SettingsPage() {
  const { token, user, loading: authLoading } = useAuth();
  const [tools, setTools] = useState<ToolInfoDto[]>([]);
  const [paymentsStatus, setPaymentsStatus] = useState<ProviderStatusDto | null>(null);
  const [emailsStatus, setEmailsStatus] = useState<ProviderStatusDto | null>(null);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    if (!token) return;
    let active = true;
    setLoading(true);
    Promise.all([
      aegisApi.tools.list(token).catch(() => []),
      aegisApi.payments.status(token).catch(() => null),
      aegisApi.emails.status(token).catch(() => null),
    ])
      .then(([t, p, e]) => {
        if (!active) return;
        setTools(t);
        setPaymentsStatus(p);
        setEmailsStatus(e);
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [token]);

  return (
    <AppShell
      title="Settings"
      subtitle="Authenticated profile, live connected tools, and backend provider governance status."
    >
      {authLoading ? (
        <LoadingState label="Verifying authentication session..." rows={3} />
      ) : !token || !user ? (
        <EmptyState
          icon={LogIn}
          title="Sign in to inspect workspace settings"
          description="Authenticate to view your account role, connected tools, and backend provider status."
          actionLabel="Sign In"
          onAction={() => {
            window.location.href = '/login';
          }}
        />
      ) : (
        <Tabs defaultValue="profile">
          <TabsList>
            <TabsTrigger value="profile">
              <User className="h-3.5 w-3.5" /> Profile
            </TabsTrigger>
            <TabsTrigger value="integrations">
              <Plug className="h-3.5 w-3.5" /> Providers &amp; Tools
            </TabsTrigger>
            <TabsTrigger value="security">
              <Shield className="h-3.5 w-3.5" /> Security Posture
            </TabsTrigger>
          </TabsList>

          <TabsContent value="profile">
            <Card>
              <CardHeader>
                <CardTitle>Authenticated User Profile</CardTitle>
                <CardDescription>Loaded directly from GET /api/v1/auth/me</CardDescription>
              </CardHeader>
              <CardContent className="grid gap-4 sm:grid-cols-2">
                <div className="rounded-lg border border-slate-800 bg-[#090e1c] p-4">
                  <p className="text-[10px] uppercase tracking-wider text-slate-500">Full Name</p>
                  <p className="mt-1 text-sm font-medium text-white">{user.name}</p>
                </div>
                <div className="rounded-lg border border-slate-800 bg-[#090e1c] p-4">
                  <p className="text-[10px] uppercase tracking-wider text-slate-500">Email</p>
                  <p className="mt-1 text-sm font-medium text-white">{user.email}</p>
                </div>
                <div className="rounded-lg border border-slate-800 bg-[#090e1c] p-4">
                  <p className="text-[10px] uppercase tracking-wider text-slate-500">Assigned Role</p>
                  <Badge variant="cyan" className="mt-1.5 font-mono text-[10px]">
                    {user.role}
                  </Badge>
                </div>
                <div className="rounded-lg border border-slate-800 bg-[#090e1c] p-4">
                  <p className="text-[10px] uppercase tracking-wider text-slate-500">User ID</p>
                  <p className="mt-1 font-mono text-xs text-slate-300">{user.id}</p>
                </div>
              </CardContent>
            </Card>
          </TabsContent>

          <TabsContent value="integrations">
            <div className="space-y-4">
              <div className="grid gap-4 md:grid-cols-2">
                <Card>
                  <CardHeader>
                    <CardTitle className="flex items-center gap-2 text-sm">
                      <Wallet className="h-4 w-4 text-cyan-300" /> Razorpay Payment Adapter
                    </CardTitle>
                    <CardDescription>Live credentials (rzp_live_*) are hard-blocked on startup</CardDescription>
                  </CardHeader>
                  <CardContent className="space-y-2 text-xs">
                    <div className="flex items-center justify-between">
                      <span className="text-slate-400">Mode</span>
                      <Badge variant={paymentsStatus?.simulated ? 'amber' : 'emerald'}>
                        {paymentsStatus?.providerMode ?? (loading ? 'Loading...' : 'Unavailable')}
                      </Badge>
                    </div>
                    <div className="flex items-center justify-between">
                      <span className="text-slate-400">Test Credentials Configured</span>
                      <span className="font-mono text-slate-200">
                        {paymentsStatus?.testCredentialsConfigured ? 'Yes' : 'No (Mock fallback)'}
                      </span>
                    </div>
                  </CardContent>
                </Card>

                <Card>
                  <CardHeader>
                    <CardTitle className="flex items-center gap-2 text-sm">
                      <Mail className="h-4 w-4 text-violet-300" /> Resend Email Adapter
                    </CardTitle>
                    <CardDescription>Human approval required before any external email send</CardDescription>
                  </CardHeader>
                  <CardContent className="space-y-2 text-xs">
                    <div className="flex items-center justify-between">
                      <span className="text-slate-400">Mode</span>
                      <Badge variant={emailsStatus?.simulated ? 'amber' : 'emerald'}>
                        {emailsStatus?.providerMode ?? (loading ? 'Loading...' : 'Unavailable')}
                      </Badge>
                    </div>
                    <div className="flex items-center justify-between">
                      <span className="text-slate-400">Default From</span>
                      <span className="truncate font-mono text-[11px] text-slate-200">
                        {emailsStatus?.defaultFromEmail ?? '—'}
                      </span>
                    </div>
                  </CardContent>
                </Card>
              </div>

              <Card>
                <CardHeader>
                  <CardTitle className="text-sm">Registered Tool Allowlist ({tools.length})</CardTitle>
                  <CardDescription>Loaded directly from GET /api/v1/tools</CardDescription>
                </CardHeader>
                <CardContent className="divide-y divide-slate-800/70">
                  {tools.map((tool) => (
                    <div key={tool.name} className="flex items-center justify-between gap-3 py-3 text-xs">
                      <div>
                        <p className="font-mono font-medium text-slate-100">{tool.name}</p>
                        <p className="text-[11px] text-slate-400">{tool.description}</p>
                      </div>
                      <div className="flex shrink-0 items-center gap-2">
                        <Badge variant="neutral" className="text-[10px]">
                          {tool.reversibility}
                        </Badge>
                        <Badge variant={tool.enabled ? 'emerald' : 'rose'} className="text-[10px]">
                          {tool.enabled ? 'Enabled' : 'Disabled'}
                        </Badge>
                      </div>
                    </div>
                  ))}
                </CardContent>
              </Card>
            </div>
          </TabsContent>

          <TabsContent value="security">
            <Card>
              <CardHeader>
                <CardTitle className="flex items-center gap-2 text-sm">
                  <Bell className="h-4 w-4 text-emerald-300" /> Enforced Backend Governance Guards
                </CardTitle>
                <CardDescription>
                  These safeguards are enforced in backend code and cannot be overridden by the LLM or frontend.
                </CardDescription>
              </CardHeader>
              <CardContent className="grid gap-3 sm:grid-cols-2 text-xs">
                {[
                  'Immutable append-only SHA-256 audit log chain',
                  'Automatic secret, JWT, API key & card redaction',
                  'Mandatory PostgreSQL Approval verification before refunds & emails',
                  'Persistent PostgreSQL idempotency records beyond BullMQ deduplication',
                  'Live Razorpay keys (rzp_live_*) explicitly blocked at startup',
                  'JWT-authenticated Socket.IO room authorization (RBAC)',
                ].map((rule) => (
                  <div
                    key={rule}
                    className="flex items-center gap-2 rounded-lg border border-emerald-500/20 bg-emerald-500/5 p-3 text-emerald-200"
                  >
                    <Shield className="h-3.5 w-3.5 shrink-0 text-emerald-400" />
                    {rule}
                  </div>
                ))}
              </CardContent>
            </Card>
          </TabsContent>
        </Tabs>
      )}
    </AppShell>
  );
}
