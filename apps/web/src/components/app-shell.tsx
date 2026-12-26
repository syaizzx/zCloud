'use client';

import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { CreditCard, LayoutDashboard, LogOut, Server, Shield, UserRound } from 'lucide-react';
import { cn } from '@/lib/utils';

interface AppShellProps {
  userName: string;
  userEmail: string;
  operator?: boolean;
  children: React.ReactNode;
}

const navItems = [
  { href: '/dashboard', label: 'Ringkasan', icon: LayoutDashboard },
  { href: '/instances', label: 'Instance Saya', icon: Server },
  { href: '/billing', label: 'Billing & Paket', icon: CreditCard },
];

export function AppShell({ userName, userEmail, operator, children }: AppShellProps) {
  const pathname = usePathname();
  const router = useRouter();
  const items = [...navItems, ...(operator ? [{ href: '/panel', label: 'Panel Operator', icon: Shield }] : []),
    { href: '/akun', label: 'Akun', icon: UserRound }];

  async function handleLogout() {
    await fetch('/api/auth/logout', { method: 'POST' });
    router.push('/masuk');
    router.refresh();
  }

  return (
    <div className="grid min-h-screen grid-cols-[minmax(0,1fr)] grid-rows-[auto_1fr] md:grid-cols-[240px_minmax(0,1fr)] md:grid-rows-1">
      <aside className="flex min-w-0 flex-col gap-3 bg-[#020a22] px-3 py-3 text-slate-200 md:gap-6 md:px-3.5 md:py-5">
        <a href="/" className="flex items-center gap-2.5 px-2 text-base font-bold tracking-tight text-white">
          <span className="grid h-7 w-7 place-items-center rounded-lg bg-white text-sm font-bold text-[#020a22]">
            z
          </span>
          zCloud
        </a>

        <nav className="flex flex-wrap gap-1 md:flex-col" aria-label="Navigasi panel">
          {items.map(item => {
            const Icon = item.icon;
            const active = pathname === item.href || pathname.startsWith(item.href + '/');
            return (
              <Link
                key={item.href}
                href={item.href}
                aria-current={active ? 'page' : undefined}
                className={cn(
                  'flex items-center gap-1.5 whitespace-nowrap rounded-xl px-2 py-2 text-xs md:gap-2.5 md:px-3 md:py-2.5 md:text-sm font-medium transition-colors',
                  active
                    ? 'bg-[#1948c8] font-semibold text-white'
                    : 'text-slate-300 hover:bg-white/10 hover:text-white',
                )}
              >
                <Icon className="h-4 w-4 shrink-0" />
                {item.label}
              </Link>
            );
          })}
          <button
            type="button"
            onClick={handleLogout}
            className="flex items-center gap-1.5 whitespace-nowrap rounded-xl px-2 py-2 text-left text-xs md:gap-2.5 md:px-3 md:py-2.5 md:text-sm font-medium text-slate-300 transition-colors hover:bg-white/10 hover:text-white"
          >
            <LogOut className="h-4 w-4 shrink-0" />
            Keluar
          </button>
        </nav>

        <div className="mt-auto hidden rounded-xl border border-white/10 bg-white/5 p-3 text-xs md:block">
          <strong className="block text-sm text-white">{userName}</strong>
          <span className="break-all text-slate-400">{userEmail}</span>
        </div>
      </aside>

      <main className="mx-auto min-w-0 w-full max-w-6xl px-5 py-7 md:px-8 md:py-9">{children}</main>
    </div>
  );
}
