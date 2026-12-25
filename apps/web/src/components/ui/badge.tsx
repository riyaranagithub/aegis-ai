import * as React from 'react';
import { cva, type VariantProps } from 'class-variance-authority';
import { cn } from '@/lib/utils';

const badgeVariants = cva(
  'inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-[11px] font-medium transition-colors whitespace-nowrap',
  {
    variants: {
      variant: {
        default: 'border-blue-500/30 bg-blue-500/15 text-blue-300',
        violet: 'border-violet-500/30 bg-violet-500/15 text-violet-300',
        cyan: 'border-cyan-500/30 bg-cyan-500/15 text-cyan-300',
        emerald: 'border-emerald-500/30 bg-emerald-500/15 text-emerald-300',
        amber: 'border-amber-500/30 bg-amber-500/15 text-amber-300',
        orange: 'border-orange-500/30 bg-orange-500/15 text-orange-300',
        rose: 'border-rose-500/30 bg-rose-500/15 text-rose-300',
        neutral: 'border-slate-700/80 bg-slate-800/70 text-slate-300',
      },
    },
    defaultVariants: {
      variant: 'default',
    },
  },
);

export interface BadgeProps
  extends React.HTMLAttributes<HTMLSpanElement>, VariantProps<typeof badgeVariants> {}

function Badge({ className, variant, ...props }: BadgeProps) {
  return <span className={cn(badgeVariants({ variant }), className)} {...props} />;
}

export { Badge, badgeVariants };
