import { ShieldCheck } from 'lucide-react';
import { cn } from '@/lib/utils';

export function AegisLogo({
  compact = false,
  className,
}: {
  compact?: boolean;
  className?: string;
}) {
  return (
    <div className={cn('inline-flex items-center gap-2.5', className)}>
      <div className="relative flex h-8 w-8 items-center justify-center rounded-lg bg-gradient-to-br from-blue-500 via-violet-500 to-cyan-400 p-[1px] shadow-md shadow-blue-900/40">
        <div className="flex h-full w-full items-center justify-center rounded-[7px] bg-[#090e1c]">
          <ShieldCheck className="h-4 w-4 text-cyan-300" />
        </div>
      </div>
      {!compact && (
        <div className="flex flex-col leading-none">
          <span className="text-sm font-bold tracking-wide text-white">
            AEGIS{' '}
            <span className="bg-gradient-to-r from-blue-400 to-cyan-300 bg-clip-text text-transparent">
              AI
            </span>
          </span>
          <span className="mt-0.5 text-[10px] font-medium tracking-wider text-slate-400 uppercase">
            Governance OS
          </span>
        </div>
      )}
    </div>
  );
}
