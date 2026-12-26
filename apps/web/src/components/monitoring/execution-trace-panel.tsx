'use client';

import React, { useMemo, useState } from 'react';
import type { AuditTraceCategory, RealtimeAuditLogEvent } from '@aegis/shared';
import {
  AlertOctagon,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  DatabaseBackup,
  FileText,
  GitBranch,
  History,
  Play,
  RotateCcw,
  Search,
  ShieldAlert,
  ShieldCheck,
  UserCheck,
} from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Input } from '@/components/ui/input';
import { cn, formatDateTime } from '@/lib/utils';

export function classifyAuditAction(action: string): AuditTraceCategory {
  const a = action.toLowerCase();
  if (a.includes('user_request')) return 'REQUEST';
  if (a.includes('plan_generated') || a.includes('tool_selected')) return 'PLAN';
  if (a.includes('policy')) return 'POLICY';
  if (a.includes('approval')) return 'APPROVAL';
  if (a.includes('checkpoint')) return 'CHECKPOINT';
  if (a.includes('retr')) return 'RETRY';
  if (a.includes('recover') || a.includes('reconcil')) return 'RECOVERY';
  if (a.includes('compensat') || a.includes('rollback')) return 'COMPENSATION';
  if (a.includes('fail') || a.includes('error') || a.includes('dlq')) return 'ERROR';
  if (a.includes('execution') || a.includes('step.completed')) return 'EXECUTION';
  return 'SYSTEM';
}

const CATEGORY_META: Record<
  AuditTraceCategory,
  { label: string; color: string; icon: React.ComponentType<{ className?: string }> }
> = {
  REQUEST: { label: 'User Request', color: 'border-blue-500/30 text-blue-300 bg-blue-500/10', icon: UserCheck },
  PLAN: { label: 'Plan & Tools', color: 'border-violet-500/30 text-violet-300 bg-violet-500/10', icon: GitBranch },
  POLICY: { label: 'Policy', color: 'border-cyan-500/30 text-cyan-300 bg-cyan-500/10', icon: ShieldCheck },
  APPROVAL: { label: 'Approval', color: 'border-amber-500/30 text-amber-300 bg-amber-500/10', icon: ShieldAlert },
  EXECUTION: { label: 'Execution', color: 'border-emerald-500/30 text-emerald-300 bg-emerald-500/10', icon: Play },
  CHECKPOINT: { label: 'Checkpoint', color: 'border-indigo-500/30 text-indigo-300 bg-indigo-500/10', icon: DatabaseBackup },
  RETRY: { label: 'Retry', color: 'border-amber-500/30 text-amber-200 bg-amber-500/10', icon: RotateCcw },
  ERROR: { label: 'Error', color: 'border-rose-500/30 text-rose-300 bg-rose-500/10', icon: AlertOctagon },
  RECOVERY: { label: 'Recovery', color: 'border-cyan-500/30 text-cyan-200 bg-cyan-500/10', icon: History },
  COMPENSATION: { label: 'Compensation', color: 'border-violet-500/30 text-violet-200 bg-violet-500/10', icon: RotateCcw },
  SYSTEM: { label: 'System', color: 'border-slate-700 text-slate-300 bg-slate-800/60', icon: FileText },
};

const ALL_CATEGORIES: Array<'ALL' | AuditTraceCategory> = [
  'ALL',
  'REQUEST',
  'PLAN',
  'POLICY',
  'APPROVAL',
  'EXECUTION',
  'CHECKPOINT',
  'RETRY',
  'ERROR',
  'RECOVERY',
  'COMPENSATION',
];

export function ExecutionTracePanel({
  events,
  emptyText = 'No audit events recorded yet.',
}: {
  events: RealtimeAuditLogEvent[];
  emptyText?: string;
}) {
  const [category, setCategory] = useState<'ALL' | AuditTraceCategory>('ALL');
  const [query, setQuery] = useState('');
  const [expandedId, setExpandedId] = useState<string | null>(null);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return events.filter((ev) => {
      const cat = classifyAuditAction(ev.action);
      if (category !== 'ALL' && cat !== category) return false;
      if (!q) return true;
      return (
        ev.action.toLowerCase().includes(q) ||
        ev.actorLabel.toLowerCase().includes(q) ||
        ev.resourceType.toLowerCase().includes(q) ||
        ev.resourceId.toLowerCase().includes(q) ||
        JSON.stringify(ev.details ?? {}).toLowerCase().includes(q)
      );
    });
  }, [events, category, query]);

  return (
    <div className="space-y-4">
      <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
        <div className="relative w-full lg:max-w-xs">
          <Search className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-slate-500" />
          <Input
            id="trace-filter-input"
            name="traceFilter"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Filter trace events, tools, actors..."
            className="pl-9 text-xs"
          />
        </div>
        <div className="flex flex-wrap gap-1.5">
          {ALL_CATEGORIES.map((cat) => (
            <button
              key={cat}
              type="button"
              onClick={() => setCategory(cat)}
              className={cn(
                'cursor-pointer rounded-full border px-2.5 py-1 text-[10px] font-medium transition',
                category === cat
                  ? 'border-blue-500/60 bg-blue-500/20 text-blue-200'
                  : 'border-slate-800 bg-[#090e1c] text-slate-400 hover:border-slate-700 hover:text-slate-200',
              )}
            >
              {cat === 'ALL' ? `All (${events.length})` : CATEGORY_META[cat].label}
            </button>
          ))}
        </div>
      </div>

      {filtered.length === 0 ? (
        <div className="rounded-lg border border-dashed border-slate-800 p-8 text-center text-xs text-slate-500">
          {emptyText}
        </div>
      ) : (
        <div className="relative space-y-2 border-l border-slate-800 pl-4">
          {filtered.map((ev) => {
            const cat = classifyAuditAction(ev.action);
            const meta = CATEGORY_META[cat];
            const Icon = meta.icon;
            const isOpen = expandedId === ev.id;

            return (
              <div
                key={ev.id}
                className="rounded-lg border border-slate-800/80 bg-[#090e1c]/90 p-3 transition hover:border-slate-700"
              >
                <button
                  type="button"
                  onClick={() => setExpandedId(isOpen ? null : ev.id)}
                  className="flex w-full cursor-pointer items-start justify-between gap-3 text-left"
                >
                  <div className="flex min-w-0 items-start gap-2.5">
                    <span
                      className={cn(
                        'mt-0.5 inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-md border',
                        meta.color,
                      )}
                    >
                      <Icon className="h-3.5 w-3.5" />
                    </span>
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-mono text-xs font-medium text-slate-100">
                          {ev.action}
                        </span>
                        <Badge variant="neutral" className="text-[10px]">
                          {ev.actorType}
                        </Badge>
                        <span className="text-[11px] text-slate-400">{ev.actorLabel}</span>
                      </div>
                      <p className="mt-1 font-mono text-[10px] text-slate-500">
                        {ev.resourceType}: {ev.resourceId}
                      </p>
                    </div>
                  </div>
                  <div className="flex shrink-0 items-center gap-2 text-[11px] text-slate-400">
                    <span>{formatDateTime(ev.createdAt)}</span>
                    {isOpen ? (
                      <ChevronDown className="h-3.5 w-3.5 text-slate-500" />
                    ) : (
                      <ChevronRight className="h-3.5 w-3.5 text-slate-500" />
                    )}
                  </div>
                </button>

                {isOpen && (
                  <div className="mt-3 space-y-2 border-t border-slate-800/80 pt-3">
                    <div className="grid gap-2 text-[10px] font-mono sm:grid-cols-2">
                      <div className="rounded border border-slate-800 bg-[#050811] px-2.5 py-1.5 text-slate-400">
                        <span className="text-slate-600">prevHash: </span>
                        {ev.prevHash.slice(0, 28)}…
                      </div>
                      <div className="rounded border border-slate-800 bg-[#050811] px-2.5 py-1.5 text-violet-300">
                        <span className="text-slate-600">eventHash: </span>
                        {ev.eventHash.slice(0, 28)}…
                      </div>
                    </div>
                    <pre className="max-h-60 overflow-auto rounded-lg border border-slate-800 bg-[#050811] p-3 font-mono text-[11px] leading-relaxed text-slate-300">
                      {JSON.stringify(ev.details ?? {}, null, 2)}
                    </pre>
                    <div className="flex items-center gap-1.5 text-[10px] text-emerald-400/90">
                      <CheckCircle2 className="h-3 w-3" />
                      Sensitive credentials redacted before SHA-256 hashing and persistence.
                    </div>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
