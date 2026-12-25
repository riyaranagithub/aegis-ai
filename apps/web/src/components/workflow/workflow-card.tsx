'use client';

import React from 'react';
import Link from 'next/link';
import { StepStatus, WorkflowStatus } from '@aegis/shared';
import { ArrowRight, ShieldCheck } from 'lucide-react';
import { RiskBadge, WorkflowStatusBadge } from '@/components/status-badges';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import type { MockWorkflow } from '@/lib/mock-data';
import { formatDuration, formatRelativeTime } from '@/lib/utils';

export function WorkflowCard({ workflow }: { workflow: MockWorkflow }) {
  const doneSteps = workflow.steps.filter(
    (s) => s.status === StepStatus.COMPLETED || s.status === StepStatus.COMPENSATED,
  ).length;
  const pct = workflow.steps.length > 0 ? Math.round((doneSteps / workflow.steps.length) * 100) : 0;

  return (
    <Card className="flex h-full flex-col justify-between transition hover:border-blue-500/40 hover:bg-[#101930]/90">
      <CardContent className="flex h-full flex-col justify-between gap-4 p-5">
        <div className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <WorkflowStatusBadge status={workflow.status} />
            <RiskBadge level={workflow.riskLevel} score={workflow.maxRiskScore} />
          </div>

          <div>
            <Link
              href={`/workflows/${workflow.id}`}
              className="text-sm font-semibold leading-snug text-white transition hover:text-cyan-300"
            >
              {workflow.title}
            </Link>
            <p className="mt-1 font-mono text-[10px] text-slate-500">
              {workflow.traceId} · {workflow.requestedBy}
            </p>
          </div>

          <div className="space-y-1.5">
            <div className="flex items-center justify-between text-[11px] text-slate-400">
              <span>
                Steps progressed ({doneSteps}/{workflow.steps.length})
              </span>
              <span className="font-mono">{pct}%</span>
            </div>
            <div className="h-1.5 w-full overflow-hidden rounded-full bg-slate-800">
              <div
                className="h-full rounded-full bg-gradient-to-r from-blue-500 to-cyan-400 transition-all"
                style={{ width: `${pct}%` }}
              />
            </div>
          </div>
        </div>

        <div className="flex items-center justify-between gap-2 border-t border-slate-800/80 pt-3">
          <span className="text-[11px] text-slate-500">
            {formatRelativeTime(workflow.updatedAt)} ·{' '}
            {formatDuration(workflow.startedAt, workflow.completedAt)}
          </span>
          <div className="flex items-center gap-1.5">
            {workflow.status === WorkflowStatus.AWAITING_APPROVAL && (
              <Button asChild variant="secondary" size="sm">
                <Link href="/approvals">
                  <ShieldCheck className="h-3.5 w-3.5 text-amber-300" /> Review
                </Link>
              </Button>
            )}
            <Button asChild variant="ghost" size="sm">
              <Link href={`/workflows/${workflow.id}`}>
                Inspect <ArrowRight className="h-3.5 w-3.5" />
              </Link>
            </Button>
          </div>
        </div>
      </CardContent>
    </Card>
  );
}
