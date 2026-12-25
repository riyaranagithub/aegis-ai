import type { Metadata } from 'next';
import type { ReactNode } from 'react';
import { AuthProvider } from '@/components/auth/auth-provider';
import { ToastProvider } from '@/components/ui/toaster';
import { AegisMockProvider } from '@/lib/mock-store';
import './globals.css';

export const metadata: Metadata = {
  title: 'AEGIS AI — Autonomous Execution & Governance Intelligence System',
  description:
    'AI security and workflow governance platform with deterministic risk controls, HITL approvals, checkpointing, and saga recovery.',
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en" className="dark">
      <body className="min-h-screen bg-[#060a14] text-slate-100 antialiased">
        <ToastProvider>
          <AuthProvider>
            <AegisMockProvider>{children}</AegisMockProvider>
          </AuthProvider>
        </ToastProvider>
      </body>
    </html>
  );
}
