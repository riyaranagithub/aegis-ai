'use client';

import React, { useMemo, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { AlertCircle, Loader2, Lock, ShieldCheck } from 'lucide-react';
import { AegisLogo } from '@/components/aegis-logo';
import { useAuth } from '@/components/auth/auth-provider';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { FormField } from '@/components/ui/form-field';
import { Input } from '@/components/ui/input';
import { useToast } from '@/components/ui/toaster';
import { useFormValidation } from '@/hooks/use-form-validation';
import { validators } from '@/lib/validation';

const DEMO_ACCOUNTS = [
  { label: 'Admin', email: 'admin@aegis-demo.local' },
  { label: 'Approver', email: 'approver@aegis-demo.local' },
  { label: 'Operator', email: 'operator@aegis-demo.local' },
  { label: 'Auditor', email: 'auditor@aegis-demo.local' },
];

export default function LoginPage() {
  const router = useRouter();
  const { login } = useAuth();
  const { toast } = useToast();
  const [submitting, setSubmitting] = useState(false);
  const [serverError, setServerError] = useState<string | null>(null);

  const schema = useMemo(
    () => ({
      email: [validators.required('Email'), validators.email('Work email')],
      password: [validators.required('Password'), validators.minLength(8, 'Password')],
    }),
    [],
  );

  const form = useFormValidation(
    { email: 'admin@aegis-demo.local', password: '' },
    schema,
  );

  const performLogin = async (email: string, password: string) => {
    setSubmitting(true);
    setServerError(null);
    try {
      const user = await login(email, password);
      toast({
        variant: 'success',
        title: `Signed in as ${user.role}`,
        description: `Authenticated against AEGIS backend (${user.email}).`,
      });
      router.push('/dashboard');
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Authentication failed.';
      setServerError(message);
      toast({
        variant: 'error',
        title: 'Sign-in failed',
        description: message,
      });
    } finally {
      setSubmitting(false);
    }
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!form.validateAll()) return;
    void performLogin(form.values.email, form.values.password);
  };

  return (
    <div className="flex min-h-screen flex-col items-center justify-center bg-[#060a14] bg-aegis-grid px-4 py-12">
      <Link href="/" className="mb-8">
        <AegisLogo />
      </Link>

      <Card className="glass-panel glow-border w-full max-w-md">
        <CardHeader className="space-y-2 text-center">
          <div className="mx-auto mb-1">
            <Badge variant="emerald">
              <ShieldCheck className="h-3 w-3" /> Real JWT Backend Authentication
            </Badge>
          </div>
          <CardTitle className="text-xl text-white">Sign in to AEGIS AI</CardTitle>
          <CardDescription>
            Authenticate to access PostgreSQL workflows, approvals, AI chat, and live audit trails.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-5">
          {serverError && (
            <div className="flex items-start gap-2 rounded-lg border border-rose-500/30 bg-rose-500/10 p-3 text-xs text-rose-200">
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-rose-400" />
              <span>{serverError}</span>
            </div>
          )}

          <form onSubmit={handleSubmit} className="space-y-4" noValidate>
            <FormField id="login-email" label="Work Email" required error={form.errors.email}>
              <Input
                id="login-email"
                type="email"
                value={form.values.email}
                onChange={(e) => form.setFieldValue('email', e.target.value)}
                onBlur={() => form.touchField('email')}
              />
            </FormField>
            <FormField id="login-password" label="Password" required error={form.errors.password}>
              <Input
                id="login-password"
                type="password"
                placeholder="Enter password"
                value={form.values.password}
                onChange={(e) => form.setFieldValue('password', e.target.value)}
                onBlur={() => form.touchField('password')}
              />
            </FormField>
            <Button type="submit" className="w-full" size="lg" disabled={submitting}>
              {submitting ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <Lock className="h-4 w-4" />
              )}
              Sign In
            </Button>
          </form>

          <div className="border-t border-slate-800/80 pt-4">
            <p className="mb-2 text-center text-[11px] font-medium text-slate-400">
              Seeded Hackathon Demo Accounts (real backend JWT login)
            </p>
            <div className="grid grid-cols-2 gap-2">
              {DEMO_ACCOUNTS.map((acct) => (
                <Button
                  key={acct.email}
                  type="button"
                  variant="secondary"
                  size="sm"
                  disabled={submitting}
                  onClick={() => void performLogin(acct.email, 'AegisDemo!2026')}
                >
                  {acct.label}
                </Button>
              ))}
            </div>
          </div>

          <p className="text-center text-xs text-slate-400">
            Don&apos;t have an account?{' '}
            <Link href="/signup" className="font-medium text-cyan-300 hover:text-cyan-200">
              Create one
            </Link>
          </p>
        </CardContent>
      </Card>
    </div>
  );
}
