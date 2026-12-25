import { BookOpen, LogOut, UtensilsCrossed, Bike, Store, ShieldCheck, ShoppingBag } from 'lucide-react';
import { useAuth } from '../lib/auth';
import { initials } from '../lib/format';
import { Logo } from './Logo';
import { SupportChat } from './SupportChat';
import type { Role } from '../lib/types';

const NAV: Record<Role, { label: string; icon: typeof ShoppingBag }> = {
  CUSTOMER: { label: 'Order food', icon: ShoppingBag },
  RESTAURANT: { label: 'Kitchen', icon: Store },
  RIDER: { label: 'Deliveries', icon: Bike },
  ADMIN: { label: 'Operations', icon: ShieldCheck },
};

export function Layout({ title, subtitle, children }: {
  title: string; subtitle?: string; children: React.ReactNode;
}) {
  const { user, logout } = useAuth();
  const role = user?.role || 'CUSTOMER';
  const Icon = NAV[role].icon;

  return (
    <div className="shell">
      <aside className="rail">
        <Logo />
        <div className="rail-nav">
          <div className="rail-active"><Icon size={17} /> {NAV[role].label}</div>
          <a href="/docs" target="_blank" rel="noreferrer"><BookOpen size={17} /> API docs</a>
        </div>
        <div className="rail-foot">
          <div className="user-chip">
            <div className="avatar">{initials(user?.name)}</div>
            <div>
              <strong>{user?.name || user?.id}</strong>
              <span className="role-tag">{role}</span>
            </div>
          </div>
          <button className="rail-logout" onClick={logout}><LogOut size={15} /> Sign out</button>
        </div>
      </aside>
      <main className="main">
        <header className="topbar">
          <div className="topbar-brand"><UtensilsCrossed size={16} /> Tomato Live</div>
          <div className="topbar-right">
            <a href="/docs" target="_blank" rel="noreferrer" className="topbar-link">API docs</a>
            <button className="topbar-logout" onClick={logout}>Sign out</button>
            <div className="avatar avatar-sm">{initials(user?.name)}</div>
          </div>
        </header>
        <div className="page">
          <div className="page-head">
            <h1>{title}</h1>
            {subtitle && <p>{subtitle}</p>}
          </div>
          {children}
        </div>
      </main>
      <SupportChat />
    </div>
  );
}
