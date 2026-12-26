'use client';

import React, { useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';
import {
  AlertTriangle,
  Bot,
  Loader2,
  LogIn,
  Play,
  Send,
  ShieldAlert,
  Sparkles,
  User,
} from 'lucide-react';
import { useAuth } from '@/components/auth/auth-provider';
import { EmptyState } from '@/components/feedback/state-views';
import { AppShell } from '@/components/layout/app-shell';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Textarea } from '@/components/ui/textarea';
import { useToast } from '@/components/ui/toaster';
import { useFormValidation } from '@/hooks/use-form-validation';
import { validators } from '@/lib/validation';
import {
  aegisApi,
  type AgentPlanResponse,
  type CreateEngineWorkflowPayload,
} from '@/services/aegis-api';

interface ChatMessage {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  planResponse?: AgentPlanResponse;
  isError?: boolean;
  timestamp: string;
}

const SAMPLE_PROMPTS = [
  'Refund ₹2,000 for order #1024 and send a confirmation email.',
  'Check payment status for order #1024 and verify refund eligibility.',
  'Issue a refund for order #1024.',
];

function riskToScore(risk: string): number {
  if (risk === 'CRITICAL') return 95;
  if (risk === 'HIGH') return 75;
  if (risk === 'MEDIUM') return 45;
  return 10;
}

function mapToEnginePayload(
  userPrompt: string,
  planRes: AgentPlanResponse,
): CreateEngineWorkflowPayload {
  return {
    title: planRes.plan.title || 'AI Planned Workflow',
    userPrompt,
    steps: planRes.plan.steps.map((step, idx) => ({
      stepKey: step.stepKey || `step_${idx + 1}`,
      sequenceNo: step.sequenceNo ?? idx + 1,
      dependsOnKeys: step.dependsOnKeys ?? [],
      toolName: step.toolName,
      actionName: step.action ?? step.toolName,
      description: step.description,
      inputPayload: step.arguments ?? {},
      reversibility:
        step.reversibility === 'NON_REVERSIBLE' || step.reversibility === 'SEMI_REVERSIBLE'
          ? step.reversibility
          : 'COMPENSATABLE',
      riskLevel: step.riskLevel,
      riskScore: riskToScore(step.riskLevel),
      policyDecision: step.requiresApproval ? 'REQUIRE_APPROVAL' : 'AUTO_ALLOW',
      requiresApproval: Boolean(step.requiresApproval),
    })),
  };
}

export default function AgentChatPage() {
  const router = useRouter();
  const { token, user } = useAuth();
  const { toast } = useToast();

  const [planning, setPlanning] = useState(false);
  const [creating, setCreating] = useState(false);
  const [lastPrompt, setLastPrompt] = useState('');
  const [activePlanRes, setActivePlanRes] = useState<AgentPlanResponse | null>(null);
  const [messages, setMessages] = useState<ChatMessage[]>([
    {
      id: 'welcome',
      role: 'assistant',
      content:
        'Describe a task in plain English. I call the backend planning API (/api/v1/agent/plan) to produce a validated execution plan. Planning never executes tools directly.',
      timestamp: 'Ready',
    },
  ]);

  const schema = useMemo(
    () => ({
      prompt: [
        validators.required('Task instruction'),
        validators.minLength(10, 'Task instruction'),
        validators.maxLength(1000, 'Task instruction'),
      ],
    }),
    [],
  );

  const form = useFormValidation({ prompt: '' }, schema);

  const submitPrompt = async (promptText: string) => {
    if (!token) return;
    const nowLabel = new Date().toLocaleTimeString('en-IN', {
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    });

    setMessages((prev) => [
      ...prev,
      { id: `u-${Date.now()}`, role: 'user', content: promptText, timestamp: nowLabel },
    ]);
    setPlanning(true);
    setLastPrompt(promptText);

    try {
      const res = await aegisApi.agent.plan(token, promptText);
      setActivePlanRes(res);

      setMessages((prev) => [
        ...prev,
        {
          id: `a-${Date.now()}`,
          role: 'assistant',
          content: res.plan.clarificationNeeded
            ? res.plan.clarificationQuestion ??
              'Additional details are needed before creating a safe plan.'
            : `Generated ${res.plan.steps.length}-step plan (${res.provider} · ${res.model}). Review steps and risk policy before creating the workflow.`,
          planResponse: res,
          timestamp: nowLabel,
        },
      ]);
    } catch (err) {
      const errMsg = err instanceof Error ? err.message : 'Backend planning request failed.';
      setMessages((prev) => [
        ...prev,
        {
          id: `e-${Date.now()}`,
          role: 'assistant',
          content: errMsg,
          isError: true,
          timestamp: nowLabel,
        },
      ]);
      toast({
        variant: 'error',
        title: 'Planning failed',
        description: errMsg,
      });
    } finally {
      setPlanning(false);
    }
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!form.validateAll()) return;
    const text = form.values.prompt.trim();
    form.setFieldValue('prompt', '');
    void submitPrompt(text);
  };

  const handleCreateWorkflow = async (autoRun: boolean) => {
    if (!token || !activePlanRes || activePlanRes.plan.clarificationNeeded) return;
    setCreating(true);
    try {
      const created = await aegisApi.engine.createWorkflow(
        token,
        mapToEnginePayload(lastPrompt, activePlanRes),
      );

      if (autoRun) {
        await aegisApi.engine.run(token, created.id);
      }

      toast({
        variant: 'success',
        title: autoRun ? 'Workflow created & started' : 'Workflow created in PostgreSQL',
        description: `Trace ID: ${created.traceId}`,
      });
      router.push(`/workflows/${created.id}`);
    } catch (err) {
      toast({
        variant: 'error',
        title: 'Workflow creation failed',
        description: err instanceof Error ? err.message : 'Backend rejected workflow creation.',
      });
    } finally {
      setCreating(false);
    }
  };

  return (
    <AppShell
      title="AI Agent Chat"
      subtitle="Connected to POST /api/v1/agent/plan (planning strictly separated from execution)."
    >
      {!token ? (
        <EmptyState
          icon={LogIn}
          title="Sign in to use AI Agent Chat"
          description="Authenticate with your AEGIS account to generate validated workflow plans and persist them to PostgreSQL."
          actionLabel="Sign In"
          onAction={() => {
            window.location.href = '/login';
          }}
        />
      ) : (
        <div className="grid gap-5 lg:grid-cols-12">
          <Card className="flex flex-col lg:col-span-7">
            <CardHeader>
              <CardTitle className="flex items-center gap-2 text-base">
                <Sparkles className="h-4 w-4 text-cyan-300" /> Natural-Language Planner
              </CardTitle>
              <CardDescription>
                Signed in as {user?.name} ({user?.role}). No tool executes during planning.
              </CardDescription>
            </CardHeader>
            <CardContent className="flex flex-1 flex-col gap-4">
              <div className="flex flex-wrap gap-1.5">
                {SAMPLE_PROMPTS.map((sample) => (
                  <button
                    key={sample}
                    type="button"
                    onClick={() => form.setFieldValue('prompt', sample)}
                    className="cursor-pointer rounded-full border border-slate-800 bg-[#090e1c] px-3 py-1 text-[11px] text-slate-300 transition hover:border-blue-500/40 hover:text-white"
                  >
                    {sample}
                  </button>
                ))}
              </div>

              <div className="max-h-[420px] flex-1 space-y-3 overflow-y-auto rounded-xl border border-slate-800/80 bg-[#050811] p-4">
                {messages.map((msg) => (
                  <div
                    key={msg.id}
                    className={`flex gap-2.5 ${msg.role === 'user' ? 'justify-end' : 'justify-start'}`}
                  >
                    {msg.role === 'assistant' && (
                      <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full border border-cyan-500/30 bg-cyan-500/10">
                        <Bot className="h-3.5 w-3.5 text-cyan-300" />
                      </div>
                    )}
                    <div
                      className={`max-w-[85%] rounded-xl border px-3.5 py-2.5 text-xs leading-relaxed ${
                        msg.isError
                          ? 'border-rose-500/35 bg-rose-500/10 text-rose-200'
                          : msg.role === 'user'
                            ? 'border-blue-500/35 bg-blue-600/20 text-blue-50'
                            : 'border-slate-800 bg-[#0c1324] text-slate-200'
                      }`}
                    >
                      <p>{msg.content}</p>
                      <p className="mt-1 text-[10px] text-slate-500">{msg.timestamp}</p>
                    </div>
                    {msg.role === 'user' && (
                      <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full border border-blue-500/30 bg-blue-500/10">
                        <User className="h-3.5 w-3.5 text-blue-300" />
                      </div>
                    )}
                  </div>
                ))}
                {planning && (
                  <div className="flex items-center gap-2 text-xs text-cyan-300">
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    Generating validated plan via backend planner...
                  </div>
                )}
              </div>

              <form onSubmit={handleSubmit} className="space-y-2">
                <Textarea
                  id="agent-prompt"
                  name="prompt"
                  value={form.values.prompt}
                  onChange={(e) => form.setFieldValue('prompt', e.target.value)}
                  placeholder="Describe the workflow task in natural language..."
                  rows={3}
                />
                {form.errors.prompt && (
                  <p className="text-[11px] text-rose-400">{form.errors.prompt}</p>
                )}
                <div className="flex justify-end">
                  <Button type="submit" disabled={planning}>
                    {planning ? (
                      <Loader2 className="h-4 w-4 animate-spin" />
                    ) : (
                      <Send className="h-4 w-4" />
                    )}
                    Generate Plan
                  </Button>
                </div>
              </form>
            </CardContent>
          </Card>

          <Card className="lg:col-span-5">
            <CardHeader>
              <CardTitle className="text-base">Structured Execution Plan</CardTitle>
              <CardDescription>
                {activePlanRes
                  ? `${activePlanRes.executionMode} · ${activePlanRes.provider.toUpperCase()} (${activePlanRes.model})`
                  : 'Submit an instruction to inspect the generated execution plan.'}
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-4">
              {!activePlanRes ? (
                <div className="rounded-lg border border-dashed border-slate-800 p-8 text-center text-xs text-slate-500">
                  No plan generated yet.
                </div>
              ) : activePlanRes.plan.clarificationNeeded ? (
                <div className="space-y-3 rounded-lg border border-amber-500/30 bg-amber-500/10 p-4 text-xs text-amber-100">
                  <div className="flex items-center gap-2 font-semibold text-amber-300">
                    <AlertTriangle className="h-4 w-4" /> Clarification Required
                  </div>
                  <p>{activePlanRes.plan.clarificationQuestion}</p>
                  {activePlanRes.plan.missingInformation.length > 0 && (
                    <ul className="list-disc pl-5 text-[11px] text-amber-200/90">
                      {activePlanRes.plan.missingInformation.map((info) => (
                        <li key={info}>{info}</li>
                      ))}
                    </ul>
                  )}
                </div>
              ) : (
                <>
                  <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-800 bg-[#090e1c] p-3">
                    <div>
                      <p className="text-sm font-medium text-white">{activePlanRes.plan.title}</p>
                      <p className="text-[11px] text-slate-400">
                        Intent: {activePlanRes.plan.intentCategory}
                      </p>
                    </div>
                    <Badge variant="amber" className="font-mono text-[10px]">
                      {activePlanRes.plan.overallRiskLevel}
                    </Badge>
                  </div>

                  <div className="max-h-[340px] space-y-2 overflow-y-auto pr-1">
                    {activePlanRes.plan.steps.map((step) => (
                      <div
                        key={step.stepKey}
                        className="rounded-lg border border-slate-800/80 bg-[#090e1c] p-3 text-xs"
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span className="font-mono font-semibold text-cyan-300">
                            {step.stepKey}. {step.toolName}
                          </span>
                          <div className="flex items-center gap-1.5">
                            <Badge
                              variant={step.requiresApproval ? 'amber' : 'neutral'}
                              className="text-[10px]"
                            >
                              {step.requiresApproval ? (
                                <>
                                  <ShieldAlert className="mr-1 h-3 w-3" /> Approval Gate
                                </>
                              ) : (
                                'Auto Allow'
                              )}
                            </Badge>
                            <Badge variant="neutral" className="text-[10px]">
                              {step.riskLevel}
                            </Badge>
                          </div>
                        </div>
                        <p className="mt-1 text-[11px] text-slate-400">{step.description}</p>
                      </div>
                    ))}
                  </div>

                  <div className="flex flex-col gap-2 pt-2 sm:flex-row">
                    <Button
                      variant="secondary"
                      className="flex-1"
                      disabled={creating}
                      onClick={() => void handleCreateWorkflow(false)}
                    >
                      {creating ? <Loader2 className="h-4 w-4 animate-spin" /> : null}
                      Save Draft Workflow
                    </Button>
                    <Button
                      className="flex-1"
                      disabled={creating}
                      onClick={() => void handleCreateWorkflow(true)}
                    >
                      {creating ? (
                        <Loader2 className="h-4 w-4 animate-spin" />
                      ) : (
                        <Play className="h-4 w-4" />
                      )}
                      Create &amp; Run
                    </Button>
                  </div>
                </>
              )}
            </CardContent>
          </Card>
        </div>
      )}
    </AppShell>
  );
}
