'use client';

import React, { useMemo, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { AlertCircle, Loader2, ShieldCheck, ShieldPlus } from 'lucide-react';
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

export default function SignupPage() {
  const router = useRouter();
  const { register } = useAuth();
  const { toast } = useToast();
  const [submitting, setSubmitting] = useState(false);
  const [serverError, setServerError] = useState<string | null>(null);

  const schema = useMemo(
    () => ({
      name: [validators.required('Full name'), validators.minLength(2, 'Full name')],
      email: [validators.required('Email'), validators.email('Work email')],
      password: [validators.required('Password'), validators.minLength(8, 'Password')],
    }),
    [],
  );

  const form = useFormValidation(
    { name: '', email: '', password: '' },
    schema,
  );

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!form.validateAll()) return;
    setSubmitting(true);
    setServerError(null);
    try {
      const user = await register(form.values.name, form.values.email, form.values.password);
      toast({
        variant: 'success',
        title: 'Account created',
        description: `Signed in as ${user.name} (${user.role}).`,
      });
      router.push('/dashboard');
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Registration failed.';
      setServerError(message);
      toast({
        variant: 'error',
        title: 'Registration failed',
        description: message,
      });
    } finally {
      setSubmitting(false);
    }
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
              <ShieldCheck className="h-3 w-3" /> Real Backend Registration
            </Badge>
          </div>
          <CardTitle className="text-xl text-white">Create your AEGIS AI account</CardTitle>
          <CardDescription>
            New self-registered accounts are assigned the least-privilege OPERATOR role.
          </CardDescription>
        </CardHeader>
        <CardContent>
          {serverError && (
            <div className="mb-4 flex items-start gap-2 rounded-lg border border-rose-500/30 bg-rose-500/10 p-3 text-xs text-rose-200">
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-rose-400" />
              <span>{serverError}</span>
            </div>
          )}

          <form onSubmit={handleSubmit} className="space-y-4" noValidate>
            <FormField id="signup-name" label="Full Name" required error={form.errors.name}>
              <Input
                id="signup-name"
                value={form.values.name}
                onChange={(e) => form.setFieldValue('name', e.target.value)}
                onBlur={() => form.touchField('name')}
              />
            </FormField>
            <FormField id="signup-email" label="Work Email" required error={form.errors.email}>
              <Input
                id="signup-email"
                type="email"
                value={form.values.email}
                onChange={(e) => form.setFieldValue('email', e.target.value)}
                onBlur={() => form.touchField('email')}
              />
            </FormField>
            <FormField
              id="signup-password"
              label="Password"
              required
              error={form.errors.password}
              hint="Minimum 8 characters."
            >
              <Input
                id="signup-password"
                type="password"
                value={form.values.password}
                onChange={(e) => form.setFieldValue('password', e.target.value)}
                onBlur={() => form.touchField('password')}
              />
            </FormField>
            <Button type="submit" className="w-full" size="lg" disabled={submitting}>
              {submitting ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <ShieldPlus className="h-4 w-4" />
              )}
              Create Account
            </Button>
          </form>

          <p className="mt-5 text-center text-xs text-slate-400">
            Already have an account?{' '}
            <Link href="/login" className="font-medium text-cyan-300 hover:text-cyan-200">
              Sign in
            </Link>
          </p>
        </CardContent>
      </Card>
    </div>
  );
}
