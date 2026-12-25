import Link from 'next/link';
import {
  ArrowRight,
  BotMessageSquare,
  CheckCircle2,
  DatabaseBackup,
  FileLock2,
  Fingerprint,
  GitBranch,
  Lock,
  RotateCcw,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
} from 'lucide-react';
import { AegisLogo } from '@/components/aegis-logo';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';

const FEATURES = [
  {
    icon: BotMessageSquare,
    title: 'Natural-Language Planning',
    description:
      'Turns plain-English operational requests into structured, typed DAG execution plans validated before a single tool runs.',
    accent: 'text-blue-400 bg-blue-500/10 border-blue-500/20',
  },
  {
    icon: ShieldAlert,
    title: 'Deterministic Risk Engine',
    description:
      'Policy rules and static tool risk floors always override AI suggestions. The LLM proposes; governance disposes.',
    accent: 'text-amber-400 bg-amber-500/10 border-amber-500/20',
  },
  {
    icon: ShieldCheck,
    title: 'Human-in-the-Loop Gates',
    description:
      'Durably pauses HIGH and CRITICAL operations with plan-hash verification, SLA timers, and dual-approval workflows.',
    accent: 'text-cyan-400 bg-cyan-500/10 border-cyan-500/20',
  },
  {
    icon: DatabaseBackup,
    title: 'Write-Ahead Checkpointing',
    description:
      'Captures PRE, INTENT, and POST execution snapshots so crashes or timeouts resume safely without duplicate charges.',
    accent: 'text-violet-400 bg-violet-500/10 border-violet-500/20',
  },
  {
    icon: RotateCcw,
    title: 'Saga Rollback & Recovery',
    description:
      'Automatically compensates reversible steps in reverse order on failure and flags non-reversible actions for review.',
    accent: 'text-rose-400 bg-rose-500/10 border-rose-500/20',
  },
  {
    icon: FileLock2,
    title: 'Tamper-Evident Audit Trail',
    description:
      'Append-only SHA-256 hash-chained event records with secret redaction, correlation IDs, and one-click verification.',
    accent: 'text-emerald-400 bg-emerald-500/10 border-emerald-500/20',
  },
];

const STEPS = [
  {
    num: '01',
    title: 'Instruct',
    desc: 'Submit a natural-language task via the AI Agent Chat composer.',
  },
  {
    num: '02',
    title: 'Plan & Score',
    desc: 'Gemini proposes a DAG; AEGIS validates schemas and computes deterministic risk.',
  },
  {
    num: '03',
    title: 'Approve Sensitive Steps',
    desc: 'High-impact actions pause inside the Approval Centre until signed off.',
  },
  {
    num: '04',
    title: 'Execute, Checkpoint & Recover',
    desc: 'Run idempotently with write-ahead checkpoints and reverse-saga rollback.',
  },
];

export default function LandingPage() {
  return (
    <div className="min-h-screen bg-[#060a14] text-slate-100">
      {/* Top Nav */}
      <header className="sticky top-0 z-40 border-b border-slate-800/70 bg-[#060a14]/80 backdrop-blur-md">
        <div className="mx-auto flex h-16 max-w-7xl items-center justify-between px-4 sm:px-6">
          <Link href="/">
            <AegisLogo />
          </Link>
          <nav className="hidden items-center gap-7 text-sm text-slate-300 md:flex">
            <a href="#safe-automation" className="transition hover:text-white">
              Safe Automation
            </a>
            <a href="#features" className="transition hover:text-white">
              Features
            </a>
            <a href="#how-it-works" className="transition hover:text-white">
              How It Works
            </a>
          </nav>
          <div className="flex items-center gap-2.5">
            <Button asChild variant="ghost" size="sm">
              <Link href="/login">Login</Link>
            </Button>
            <Button asChild size="sm">
              <Link href="/signup">Sign Up</Link>
            </Button>
          </div>
        </div>
      </header>

      {/* Hero */}
      <section className="relative overflow-hidden bg-aegis-grid">
        <div className="pointer-events-none absolute -top-32 left-1/2 h-[520px] w-[820px] -translate-x-1/2 rounded-full bg-gradient-to-tr from-blue-600/20 via-violet-600/20 to-cyan-500/10 blur-3xl" />

        <div className="relative mx-auto grid max-w-7xl items-center gap-12 px-4 py-20 sm:px-6 lg:grid-cols-12 lg:py-28">
          <div className="lg:col-span-7">
            <Badge variant="cyan" className="mb-5 px-3 py-1">
              <Sparkles className="h-3 w-3" />
              Autonomous Execution &amp; Governance Intelligence System
            </Badge>

            <h1 className="text-4xl font-bold leading-tight tracking-tight text-white sm:text-5xl lg:text-6xl">
              Autonomous AI agents you can{' '}
              <span className="bg-gradient-to-r from-blue-400 via-violet-400 to-cyan-300 bg-clip-text text-transparent">
                trust with real actions.
              </span>
            </h1>

            <p className="mt-6 max-w-2xl text-base leading-relaxed text-slate-300 sm:text-lg">
              AEGIS AI turns natural-language instructions into governed, checkpointed workflows.
              Every sensitive operation pauses for human approval, executes idempotently, and rolls
              back cleanly when failures occur.
            </p>

            <div className="mt-8 flex flex-wrap items-center gap-3">
              <Button asChild size="lg">
                <Link href="/dashboard">
                  Open Dashboard <ArrowRight className="h-4 w-4" />
                </Link>
              </Button>
              <Button asChild size="lg" variant="secondary">
                <Link href="/chat">Try AI Agent Chat</Link>
              </Button>
            </div>

            <div className="mt-8 flex flex-wrap items-center gap-x-6 gap-y-2 text-xs text-slate-400">
              <span className="inline-flex items-center gap-1.5">
                <CheckCircle2 className="h-3.5 w-3.5 text-emerald-400" /> Deterministic Risk Floors
              </span>
              <span className="inline-flex items-center gap-1.5">
                <Fingerprint className="h-3.5 w-3.5 text-cyan-400" /> Idempotency by Default
              </span>
              <span className="inline-flex items-center gap-1.5">
                <Lock className="h-3.5 w-3.5 text-violet-400" /> Hash-Chained Audit Trail
              </span>
            </div>
          </div>

          {/* Right Preview Card */}
          <div className="lg:col-span-5">
            <div className="glass-panel glow-border rounded-2xl p-5">
              <div className="flex items-center justify-between border-b border-slate-800/80 pb-3">
                <div className="flex items-center gap-2">
                  <GitBranch className="h-4 w-4 text-cyan-400" />
                  <span className="text-xs font-semibold text-white">Live Governance Preview</span>
                </div>
                <Badge variant="amber">Awaiting Approval</Badge>
              </div>

              <div className="mt-4 rounded-lg border border-slate-800 bg-[#090e1c] p-3 text-xs text-slate-300">
                <span className="text-slate-500">Prompt:</span> &ldquo;Issue ₹2,500 refund for Order
                #4821 and send an apology email.&rdquo;
              </div>

              <div className="mt-4 space-y-2.5">
                <div className="flex items-center justify-between rounded-lg border border-emerald-500/20 bg-emerald-500/5 px-3 py-2.5">
                  <div>
                    <p className="font-mono text-[11px] text-emerald-300">1. order.lookup</p>
                    <p className="text-[11px] text-slate-400">Checkpoint saved · ORD-4821</p>
                  </div>
                  <Badge variant="emerald">LOW · 8</Badge>
                </div>

                <div className="flex items-center justify-between rounded-lg border border-amber-500/30 bg-amber-500/10 px-3 py-2.5">
                  <div>
                    <p className="font-mono text-[11px] text-amber-200">2. payment.refund</p>
                    <p className="text-[11px] text-amber-300/80">
                      Paused · Human sign-off required
                    </p>
                  </div>
                  <Badge variant="orange">HIGH · 76</Badge>
                </div>

                <div className="flex items-center justify-between rounded-lg border border-slate-800 bg-slate-900/50 px-3 py-2.5">
                  <div>
                    <p className="font-mono text-[11px] text-slate-300">3. email.send</p>
                    <p className="text-[11px] text-slate-500">Non-reversible · Queued after #2</p>
                  </div>
                  <Badge variant="amber">MED · 42</Badge>
                </div>
              </div>

              <div className="mt-4 flex items-center justify-between border-t border-slate-800/80 pt-3 text-[11px] text-slate-400">
                <span className="font-mono">planHash: sha256:4a9c...39ab</span>
                <span className="text-cyan-300">Simulated Preview</span>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* Safe Automation Philosophy */}
      <section
        id="safe-automation"
        className="border-y border-slate-800/80 bg-[#090e1c]/70 py-16 sm:py-20"
      >
        <div className="mx-auto max-w-5xl px-4 text-center sm:px-6">
          <p className="text-xs font-semibold uppercase tracking-[0.2em] text-cyan-400">
            Core Principle
          </p>
          <h2 className="mt-3 text-2xl font-bold text-white sm:text-3xl">
            The LLM proposes. Governance disposes. Execution runs.
          </h2>
          <p className="mx-auto mt-4 max-w-3xl text-sm leading-relaxed text-slate-400 sm:text-base">
            Direct LLM-to-API agent loops break in production: they hallucinate parameters, double
            charge on timeouts, and execute irreversible actions without consent. AEGIS wraps every
            AI plan in deterministic schema validation, static risk floors, durable approval pauses,
            and compensating saga rollbacks.
          </p>
        </div>
      </section>

      {/* Features */}
      <section id="features" className="mx-auto max-w-7xl px-4 py-20 sm:px-6">
        <div className="max-w-2xl">
          <p className="text-xs font-semibold uppercase tracking-[0.2em] text-blue-400">
            Platform Capabilities
          </p>
          <h2 className="mt-2 text-2xl font-bold text-white sm:text-3xl">
            Built for accountability from prompt to rollback
          </h2>
        </div>

        <div className="mt-10 grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
          {FEATURES.map((feat) => {
            const Icon = feat.icon;
            return (
              <div
                key={feat.title}
                className="group rounded-xl border border-slate-800/80 bg-[#0d1426]/80 p-6 transition hover:border-blue-500/40 hover:bg-[#101930]"
              >
                <div
                  className={`inline-flex h-10 w-10 items-center justify-center rounded-lg border ${feat.accent}`}
                >
                  <Icon className="h-5 w-5" />
                </div>
                <h3 className="mt-4 text-base font-semibold text-white">{feat.title}</h3>
                <p className="mt-2 text-sm leading-relaxed text-slate-400">{feat.description}</p>
              </div>
            );
          })}
        </div>
      </section>

      {/* How It Works */}
      <section id="how-it-works" className="border-t border-slate-800/80 bg-[#090e1c]/50 py-20">
        <div className="mx-auto max-w-7xl px-4 sm:px-6">
          <div className="text-center">
            <p className="text-xs font-semibold uppercase tracking-[0.2em] text-violet-400">
              How It Works
            </p>
            <h2 className="mt-2 text-2xl font-bold text-white sm:text-3xl">
              Four governed steps from intent to verified outcome
            </h2>
          </div>

          <div className="mt-12 grid gap-5 sm:grid-cols-2 lg:grid-cols-4">
            {STEPS.map((s) => (
              <div
                key={s.num}
                className="relative rounded-xl border border-slate-800/80 bg-[#0d1426] p-5"
              >
                <span className="font-mono text-2xl font-bold text-blue-500/40">{s.num}</span>
                <h3 className="mt-3 text-sm font-semibold text-white">{s.title}</h3>
                <p className="mt-2 text-xs leading-relaxed text-slate-400">{s.desc}</p>
              </div>
            ))}
          </div>

          <div className="mt-14 flex flex-col items-center justify-between gap-6 rounded-2xl border border-blue-500/25 bg-gradient-to-r from-blue-600/10 via-violet-600/10 to-cyan-500/10 p-8 sm:flex-row">
            <div>
              <h3 className="text-xl font-bold text-white">Explore the interactive AEGIS AI UI</h3>
              <p className="mt-1 text-sm text-slate-300">
                Inspect live-style mock workflows, approvals, checkpoints, and rollback controls.
              </p>
            </div>
            <div className="flex shrink-0 gap-3">
              <Button asChild variant="secondary">
                <Link href="/login">Login</Link>
              </Button>
              <Button asChild>
                <Link href="/dashboard">
                  Enter Console <ArrowRight className="h-4 w-4" />
                </Link>
              </Button>
            </div>
          </div>
        </div>
      </section>

      <footer className="border-t border-slate-800/80 py-8">
        <div className="mx-auto flex max-w-7xl flex-col items-center justify-between gap-4 px-4 text-xs text-slate-500 sm:flex-row sm:px-6">
          <AegisLogo />
          <p>Autonomous Execution &amp; Governance Intelligence System · UI Preview (Mock Data)</p>
        </div>
      </footer>
    </div>
  );
}
