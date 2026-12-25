'use client';

import React from 'react';
import { AlertTriangle, Inbox, RefreshCw } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';

export function LoadingState({
  label = 'Loading data from mock service...',
  rows = 3,
}: {
  label?: string;
  rows?: number;
}) {
  return (
    <Card>
      <CardContent className="space-y-4 p-6" role="status" aria-busy="true">
        <p className="text-xs font-medium text-slate-400">{label}</p>
        <div className="space-y-3">
          {Array.from({ length: rows }).map((_, i) => (
            <div
              key={i}
              className="animate-pulse rounded-lg border border-slate-800/80 bg-[#090e1c] p-4"
            >
              <div className="flex items-center justify-between gap-4">
                <div className="h-3.5 w-1/3 rounded bg-slate-800" />
                <div className="h-5 w-20 rounded-full bg-slate-800" />
              </div>
              <div className="mt-3 h-2.5 w-2/3 rounded bg-slate-800/80" />
            </div>
          ))}
        </div>
      </CardContent>
    </Card>
  );
}

export function EmptyState({
  icon: Icon = Inbox,
  title,
  description,
  actionLabel,
  onAction,
}: {
  icon?: React.ComponentType<{ className?: string }>;
  title: string;
  description: string;
  actionLabel?: string;
  onAction?: () => void;
}) {
  return (
    <Card>
      <CardContent className="flex flex-col items-center justify-center px-6 py-14 text-center">
        <div className="flex h-12 w-12 items-center justify-center rounded-xl border border-slate-800 bg-[#090e1c] text-slate-400">
          <Icon className="h-5 w-5" />
        </div>
        <h3 className="mt-4 text-sm font-semibold text-white">{title}</h3>
        <p className="mt-1.5 max-w-sm text-xs leading-relaxed text-slate-400">{description}</p>
        {actionLabel && onAction && (
          <Button variant="secondary" size="sm" className="mt-5" onClick={onAction}>
            {actionLabel}
          </Button>
        )}
      </CardContent>
    </Card>
  );
}

export function ErrorState({
  title = 'Unable to load data',
  message,
  onRetry,
  retryLabel = 'Retry Request',
}: {
  title?: string;
  message: string;
  onRetry?: () => void;
  retryLabel?: string;
}) {
  return (
    <Card className="border-rose-500/35 bg-rose-500/5">
      <CardContent className="flex flex-col items-center justify-center px-6 py-12 text-center">
        <div className="flex h-12 w-12 items-center justify-center rounded-xl border border-rose-500/30 bg-rose-500/15 text-rose-300">
          <AlertTriangle className="h-5 w-5" />
        </div>
        <h3 className="mt-4 text-sm font-semibold text-rose-100">{title}</h3>
        <p className="mt-1.5 max-w-md text-xs leading-relaxed text-rose-200/80">{message}</p>
        {onRetry && (
          <Button
            variant="outline"
            size="sm"
            className="mt-5 border-rose-500/40 text-rose-200"
            onClick={onRetry}
          >
            <RefreshCw className="h-3.5 w-3.5" /> {retryLabel}
          </Button>
        )}
      </CardContent>
    </Card>
  );
}
