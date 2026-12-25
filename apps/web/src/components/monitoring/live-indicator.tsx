'use client';

import React from 'react';
import { Radio, ShieldAlert, WifiOff } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import type { LiveConnectionState } from '@/hooks/use-workflow-live';

export function LiveIndicator({
  state,
  lastEventAt,
}: {
  state: LiveConnectionState;
  lastEventAt?: string | null;
}) {
  if (state === 'LIVE') {
    return (
      <Badge variant="emerald" className="gap-1.5 font-mono text-[10px] tracking-wide">
        <span className="relative flex h-2 w-2">
          <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-emerald-400 opacity-75" />
          <span className="relative inline-flex h-2 w-2 rounded-full bg-emerald-400" />
        </span>
        LIVE
        {lastEventAt && (
          <span className="text-emerald-200/80">
            · {new Date(lastEventAt).toLocaleTimeString('en-IN', { hour12: false })}
          </span>
        )}
      </Badge>
    );
  }

  if (state === 'CONNECTING') {
    return (
      <Badge variant="cyan" className="gap-1.5 font-mono text-[10px] tracking-wide">
        <Radio className="h-3 w-3 animate-pulse" />
        CONNECTING
      </Badge>
    );
  }

  if (state === 'DENIED') {
    return (
      <Badge variant="rose" className="gap-1.5 font-mono text-[10px] tracking-wide">
        <ShieldAlert className="h-3 w-3" />
        RESTRICTED
      </Badge>
    );
  }

  return (
    <Badge variant="neutral" className="gap-1.5 font-mono text-[10px] tracking-wide">
      <WifiOff className="h-3 w-3" />
      OFFLINE
    </Badge>
  );
}
