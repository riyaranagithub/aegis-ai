'use client';

import React, { useEffect, useState } from 'react';
import { AlertTriangle, FlaskConical, Loader2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';

interface ConfirmModalProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  description: string;
  impactNotes?: string[];
  confirmLabel?: string;
  cancelLabel?: string;
  variant?: 'default' | 'warning' | 'danger';
  requireText?: string;
  simulatedNotice?: string;
  loading?: boolean;
  onConfirm: () => void | Promise<void>;
}

export function ConfirmModal({
  open,
  onOpenChange,
  title,
  description,
  impactNotes = [],
  confirmLabel = 'Confirm Action',
  cancelLabel = 'Cancel',
  variant = 'warning',
  requireText,
  simulatedNotice = 'Mock environment only: confirming records a simulated local state change without mutating real external systems.',
  loading = false,
  onConfirm,
}: ConfirmModalProps) {
  const [typed, setTyped] = useState('');

  useEffect(() => {
    if (!open) setTyped('');
  }, [open]);

  const keywordMatched = !requireText || typed.trim() === requireText;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <AlertTriangle
              className={
                variant === 'danger'
                  ? 'h-4 w-4 text-rose-400'
                  : variant === 'warning'
                    ? 'h-4 w-4 text-amber-400'
                    : 'h-4 w-4 text-cyan-400'
              }
            />
            {title}
          </DialogTitle>
          <DialogDescription className="pt-1 leading-relaxed">{description}</DialogDescription>
        </DialogHeader>

        {impactNotes.length > 0 && (
          <ul className="space-y-1.5 rounded-lg border border-slate-800 bg-[#090e1c] p-3 text-xs text-slate-300">
            {impactNotes.map((note) => (
              <li key={note} className="flex gap-2">
                <span className="text-slate-500">•</span>
                <span>{note}</span>
              </li>
            ))}
          </ul>
        )}

        <div className="flex items-start gap-2 rounded-lg border border-cyan-500/20 bg-cyan-500/5 px-3 py-2 text-[11px] leading-relaxed text-cyan-200">
          <FlaskConical className="mt-0.5 h-3.5 w-3.5 shrink-0 text-cyan-400" />
          <span>{simulatedNotice}</span>
        </div>

        {requireText && (
          <div className="space-y-1.5">
            <label htmlFor="confirm-keyword" className="text-xs font-medium text-slate-300">
              Type <span className="font-mono text-rose-300">{requireText}</span> to confirm
            </label>
            <Input
              id="confirm-keyword"
              value={typed}
              onChange={(e) => setTyped(e.target.value)}
              placeholder={requireText}
              autoComplete="off"
            />
          </div>
        )}

        <DialogFooter>
          <Button variant="ghost" size="sm" onClick={() => onOpenChange(false)} disabled={loading}>
            {cancelLabel}
          </Button>
          <Button
            variant={
              variant === 'danger' ? 'destructive' : variant === 'warning' ? 'secondary' : 'default'
            }
            size="sm"
            disabled={!keywordMatched || loading}
            onClick={() => void onConfirm()}
          >
            {loading && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
            {confirmLabel}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
