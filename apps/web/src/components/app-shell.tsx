'use client';

import { useRef, useState } from 'react';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { CreditCard, LayoutDashboard, LogOut, Menu, Server, Shield, UserRound } from 'lucide-react';
import { ThemeToggle } from './theme-toggle';

interface AppShellProps {
  userName: string;
  userEmail: string;
  operator?: boolean;
  compact?: boolean;
  enrollment?: boolean;
  children: React.ReactNode;
}

const customerItems = [
  { href: '/dashboard', label: 'Ringkasan', icon: LayoutDashboard },
  { href: '/instances', label: 'Instance Saya', icon: Server },
  { href: '/billing', label: 'Billing & Paket', icon: CreditCard },
];

export function AppShell({ userName, userEmail, operator, compact, enrollment, children }: AppShellProps) {
  const pathname = usePathname();
  const router = useRouter();
  const menu = useRef<HTMLDetailsElement>(null);
  const [logoutError, setLogoutError] = useState(false);
  const adminView = pathname.startsWith('/panel');
  const items = enrollment ? [] : adminView ? [
    { href: '/panel', label: 'Ringkasan', icon: LayoutDashboard },
    { href: '/panel/akses', label: 'Pengguna & Akses', icon: Shield },
  ] : [...customerItems, ...(operator ? [{ href: '/panel', label: 'Panel Admin', icon: Shield }] : [])];
  if (!enrollment) items.push({ href: '/akun', label: 'Akun', icon: UserRound });

  async function handleLogout() {
    setLogoutError(false);
    try {
      const response = await fetch('/api/auth/logout', { method: 'POST' });
      if (!response.ok) throw new Error();
      router.replace('/masuk');
      router.refresh();
    } catch { setLogoutError(true); }
  }

  const brand = <Link href={enrollment ? '/akun' : adminView ? '/panel' : '/dashboard'} className="zc-brand">
    <span>z</span><strong>zCloud</strong>{adminView && <small>Admin</small>}
  </Link>;

  function navigation() {
    return <nav className="zc-navigation" aria-label={adminView ? 'Navigasi admin' : 'Navigasi pelanggan'}>
      {items.map(({ href, label, icon: Icon }) => {
        const active = pathname === href || (href === '/instances' && pathname.startsWith('/instances/'));
        return <Link key={href} href={href} aria-current={active ? 'page' : undefined}
          onClick={() => { if (menu.current) menu.current.open = false; }}>
          <Icon size={17} aria-hidden="true" />{label}
        </Link>;
      })}
      <button type="button" onClick={() => void handleLogout()}><LogOut size={17} aria-hidden="true" />Keluar</button>
      {logoutError && <p role="alert" className="px-2 text-xs">Gagal keluar. Coba lagi.</p>}
    </nav>;
  }

  return (
    <div className={`zc-surface zc-shell${compact || enrollment ? ' zc-shell-compact' : ''}`}>
      <aside className="zc-sidebar">
        <div className="zc-sidebar-navigation">
          <div className="zc-sidebar-inner">
            {brand}
            {navigation()}
          </div>
        </div>
        <div className="zc-sidebar-user">
          <div className="zc-avatar" aria-hidden="true">{userName.slice(0, 1).toUpperCase()}</div>
          <div className="min-w-0"><strong className="block truncate text-sm">{userName}</strong><small className="block truncate zc-muted">{userEmail}</small></div>
          <ThemeToggle />
        </div>
      </aside>
      <header className="zc-topbar">
        <div className="zc-topbar-inner">
          {brand}
          <div className="flex items-center gap-2">
            <ThemeToggle />
            <details className="zc-menu" ref={menu} onKeyDown={event => {
              if (event.key === 'Escape') { event.currentTarget.open = false; event.currentTarget.querySelector('summary')?.focus(); }
            }}>
              <summary aria-label="Buka navigasi"><Menu size={19} /></summary>
              {navigation()}
            </details>
          </div>
        </div>
      </header>
      <main className={`zc-main${adminView ? ' zc-admin-main' : ''}`}>{children}</main>
    </div>
  );
}
