'use client';

import React, { createContext, useCallback, useContext, useState } from 'react';
import { AlertTriangle, CheckCircle2, FlaskConical, Info, X, XCircle } from 'lucide-react';
import { cn } from '@/lib/utils';

export type ToastVariant = 'info' | 'warning' | 'error' | 'simulated' | 'success';

export interface ToastItem {
  id: string;
  title: string;
  description?: string;
  variant?: ToastVariant;
  durationMs?: number;
}

interface ToastContextValue {
  toast: (item: Omit<ToastItem, 'id'>) => void;
  dismiss: (id: string) => void;
}

const ToastContext = createContext<ToastContextValue | null>(null);

const VARIANT_STYLES: Record<
  ToastVariant,
  { border: string; icon: React.ComponentType<{ className?: string }>; iconColor: string }
> = {
  info: {
    border: 'border-blue-500/35 bg-[#0c162b]/95',
    icon: Info,
    iconColor: 'text-blue-400',
  },
  simulated: {
    border: 'border-cyan-500/35 bg-[#081a24]/95',
    icon: FlaskConical,
    iconColor: 'text-cyan-300',
  },
  warning: {
    border: 'border-amber-500/40 bg-[#1a1508]/95',
    icon: AlertTriangle,
    iconColor: 'text-amber-300',
  },
  error: {
    border: 'border-rose-500/40 bg-[#1d0c14]/95',
    icon: XCircle,
    iconColor: 'text-rose-400',
  },
  success: {
    border: 'border-emerald-500/35 bg-[#081b15]/95',
    icon: CheckCircle2,
    iconColor: 'text-emerald-400',
  },
};

export function ToastProvider({ children }: { children: React.ReactNode }) {
  const [toasts, setToasts] = useState<ToastItem[]>([]);

  const dismiss = useCallback((id: string) => {
    setToasts((prev) => prev.filter((t) => t.id !== id));
  }, []);

  const toast = useCallback(
    ({ durationMs = 4500, variant = 'info', ...rest }: Omit<ToastItem, 'id'>) => {
      const id = `tst-${Date.now()}-${Math.random().toString(16).slice(2, 6)}`;
      setToasts((prev) => [...prev.slice(-3), { id, variant, durationMs, ...rest }]);
      window.setTimeout(() => {
        setToasts((prev) => prev.filter((t) => t.id !== id));
      }, durationMs);
    },
    [],
  );

  return (
    <ToastContext.Provider value={{ toast, dismiss }}>
      {children}
      <div
        aria-live="polite"
        aria-label="Notifications"
        className="pointer-events-none fixed bottom-4 right-4 z-[60] flex w-[calc(100%-2rem)] max-w-sm flex-col gap-2.5"
      >
        {toasts.map((item) => {
          const style = VARIANT_STYLES[item.variant ?? 'info'];
          const Icon = style.icon;
          return (
            <div
              key={item.id}
              role="status"
              className={cn(
                'pointer-events-auto flex items-start gap-3 rounded-xl border p-3.5 shadow-2xl backdrop-blur-md transition-all',
                style.border,
              )}
            >
              <Icon className={cn('mt-0.5 h-4 w-4 shrink-0', style.iconColor)} />
              <div className="min-w-0 flex-1">
                <p className="text-xs font-semibold text-white">{item.title}</p>
                {item.description && (
                  <p className="mt-1 text-[11px] leading-relaxed text-slate-300">
                    {item.description}
                  </p>
                )}
              </div>
              <button
                type="button"
                onClick={() => dismiss(item.id)}
                className="rounded p-0.5 text-slate-400 transition hover:bg-slate-800/80 hover:text-white cursor-pointer"
                aria-label="Dismiss notification"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          );
        })}
      </div>
    </ToastContext.Provider>
  );
}

export function useToast() {
  const ctx = useContext(ToastContext);
  if (!ctx) throw new Error('useToast must be used within ToastProvider');
  return ctx;
}
