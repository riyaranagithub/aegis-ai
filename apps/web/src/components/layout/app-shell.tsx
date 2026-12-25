'use client';

import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import {
  BotMessageSquare,
  GitBranch,
  History,
  LayoutDashboard,
  LogIn,
  LogOut,
  Menu,
  Presentation,
  Radio,
  Settings,
  ShieldCheck,
  Sparkles,
  X,
} from 'lucide-react';
import { AegisLogo } from '@/components/aegis-logo';
import { useAuth } from '@/components/auth/auth-provider';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';
import { aegisApi } from '@/services/aegis-api';

interface AppShellProps {
  title: string;
  subtitle?: string;
  actions?: React.ReactNode;
  children: React.ReactNode;
}

export function AppShell({ title, subtitle, actions, children }: AppShellProps) {
  const pathname = usePathname();
  const router = useRouter();
  const { user, token, logout } = useAuth();
  const [mobileOpen, setMobileOpen] = useState(false);
  const [pendingCount, setPendingCount] = useState<number>(0);

  useEffect(() => {
    if (!mobileOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setMobileOpen(false);
    };
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    window.addEventListener('keydown', onKeyDown);
    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [mobileOpen]);

  useEffect(() => {
    if (!token) {
      setPendingCount(0);
      return;
    }
    let active = true;
    aegisApi.monitoring
      .liveSummary(token)
      .then((summary) => {
        if (active) setPendingCount(summary.pendingApprovals);
      })
      .catch(() => {
        // Leave badge quiet if offline
      });
    return () => {
      active = false;
    };
  }, [token, pathname]);

  const navItems = [
    { href: '/demo', label: 'Demo Deck', icon: Presentation },
    { href: '/dashboard', label: 'Dashboard', icon: LayoutDashboard },
    { href: '/chat', label: 'AI Agent Chat', icon: BotMessageSquare },
    {
      href: '/approvals',
      label: 'Approval Centre',
      icon: ShieldCheck,
      badge: pendingCount > 0 ? pendingCount : undefined,
    },
    {
      href: '/workflows',
      label: 'Workflows',
      icon: GitBranch,
      matchPrefix: '/workflows',
    },
    { href: '/history', label: 'Audit & History', icon: History },
    { href: '/settings', label: 'Settings', icon: Settings },
  ];

  const isActive = (item: (typeof navItems)[number]) => {
    if (item.matchPrefix) return pathname.startsWith(item.matchPrefix);
    return pathname === item.href || pathname.startsWith(`${item.href}/`);
  };

  const initials = user
    ? user.name
        .split(/\s+/)
        .map((p) => p[0])
        .join('')
        .slice(0, 2)
        .toUpperCase()
    : '??';

  const SidebarContent = () => (
    <div className="flex h-full flex-col">
      <div className="flex h-16 items-center justify-between border-b border-slate-800/80 px-5">
        <Link href="/" onClick={() => setMobileOpen(false)}>
          <AegisLogo />
        </Link>
        <button
          type="button"
          className="rounded-md p-1 text-slate-400 hover:bg-slate-800 hover:text-white lg:hidden"
          onClick={() => setMobileOpen(false)}
          aria-label="Close navigation"
        >
          <X className="h-5 w-5" />
        </button>
      </div>

      <div className="px-3 pt-4">
        <Button asChild size="sm" className="w-full justify-start">
          <Link href="/chat" onClick={() => setMobileOpen(false)}>
            <Sparkles className="h-3.5 w-3.5" />
            New Agent Task
          </Link>
        </Button>
      </div>

      <nav className="mt-5 flex-1 space-y-1 px-3">
        <p className="mb-2 px-2.5 text-[10px] font-semibold uppercase tracking-widest text-slate-500">
          Control Plane
        </p>
        {navItems.map((item) => {
          const Icon = item.icon;
          const active = isActive(item);
          return (
            <Link
              key={item.label}
              href={item.href}
              onClick={() => setMobileOpen(false)}
              aria-current={active ? 'page' : undefined}
              className={cn(
                'flex items-center justify-between rounded-lg px-3 py-2 text-sm font-medium transition-all',
                active
                  ? 'border border-blue-500/30 bg-gradient-to-r from-blue-600/20 to-violet-600/10 text-white shadow-sm'
                  : 'border border-transparent text-slate-400 hover:bg-slate-800/50 hover:text-slate-100',
              )}
            >
              <span className="flex items-center gap-2.5">
                <Icon className={cn('h-4 w-4', active ? 'text-cyan-300' : 'text-slate-400')} />
                {item.label}
              </span>
              {item.badge !== undefined && (
                <span className="inline-flex h-5 min-w-5 items-center justify-center rounded-full border border-amber-500/35 bg-amber-500/20 px-1.5 text-[11px] font-semibold text-amber-300">
                  {item.badge}
                </span>
              )}
            </Link>
          );
        })}
      </nav>

      <div className="border-t border-slate-800/80 p-4">
        <div
          className={cn(
            'rounded-lg border p-3',
            token
              ? 'border-emerald-500/25 bg-emerald-500/5'
              : 'border-amber-500/25 bg-amber-500/5',
          )}
        >
          <div
            className={cn(
              'flex items-center gap-2 text-xs font-medium',
              token ? 'text-emerald-300' : 'text-amber-300',
            )}
          >
            <Radio className="h-3.5 w-3.5" />
            {token ? 'Live Backend Connected' : 'Authentication Required'}
          </div>
          <p className="mt-1 text-[11px] leading-relaxed text-slate-400">
            {token
              ? 'PostgreSQL, Socket.IO, and governance gates active.'
              : 'Sign in with JWT to access workflows, approvals, and audit trails.'}
          </p>
        </div>

        {user ? (
          <div className="mt-3 flex items-center gap-2.5 rounded-lg p-2">
            <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-gradient-to-br from-blue-600 to-violet-600 text-xs font-semibold text-white">
              {initials}
            </div>
            <div className="min-w-0 flex-1">
              <p className="truncate text-xs font-medium text-slate-100">{user.name}</p>
              <p className="truncate text-[11px] text-slate-500">{user.role}</p>
            </div>
            <button
              type="button"
              onClick={() => {
                logout();
                router.push('/login');
              }}
              aria-label="Sign out"
              title="Sign out"
              className="cursor-pointer rounded-md p-1.5 text-slate-400 transition hover:bg-slate-800 hover:text-rose-300"
            >
              <LogOut className="h-4 w-4" />
            </button>
          </div>
        ) : (
          <Button asChild variant="secondary" size="sm" className="mt-3 w-full">
            <Link href="/login">
              <LogIn className="h-3.5 w-3.5" /> Sign In
            </Link>
          </Button>
        )}
      </div>
    </div>
  );

  return (
    <div className="flex min-h-screen bg-[#060a14]">
      {/* Desktop Sidebar */}
      <aside className="fixed inset-y-0 left-0 z-30 hidden w-64 border-r border-slate-800/80 bg-[#090e1c] lg:block">
        <SidebarContent />
      </aside>

      {/* Mobile Drawer */}
      {mobileOpen && (
        <div className="fixed inset-0 z-50 lg:hidden">
          <div
            className="fixed inset-0 bg-black/70 backdrop-blur-sm"
            onClick={() => setMobileOpen(false)}
          />
          <aside className="fixed inset-y-0 left-0 w-72 border-r border-slate-800 bg-[#090e1c] shadow-2xl">
            <SidebarContent />
          </aside>
        </div>
      )}

      {/* Main Content */}
      <div className="flex min-w-0 flex-1 flex-col lg:pl-64">
        <header className="sticky top-0 z-20 flex h-16 items-center justify-between gap-4 border-b border-slate-800/80 bg-[#060a14]/85 px-4 backdrop-blur-md sm:px-6">
          <div className="flex min-w-0 items-center gap-3">
            <button
              type="button"
              className="rounded-lg border border-slate-800 p-2 text-slate-300 hover:bg-slate-800 lg:hidden"
              onClick={() => setMobileOpen(true)}
              aria-label="Open navigation"
            >
              <Menu className="h-4 w-4" />
            </button>
            <div className="min-w-0">
              <h1 className="truncate text-base font-semibold tracking-tight text-white sm:text-lg">
                {title}
              </h1>
              {subtitle && (
                <p className="hidden truncate text-xs text-slate-400 sm:block">{subtitle}</p>
              )}
            </div>
          </div>

          <div className="flex shrink-0 items-center gap-2.5">
            {token ? (
              <Badge variant="emerald" className="hidden sm:inline-flex">
                <Radio className="h-3 w-3" /> API Connected
              </Badge>
            ) : (
              <Badge variant="amber" className="hidden sm:inline-flex">
                Signed Out
              </Badge>
            )}
            {actions}
          </div>
        </header>

        <main className="mx-auto w-full max-w-[1440px] flex-1 p-4 sm:p-6">{children}</main>
      </div>
    </div>
  );
}
