import { NavLink, Outlet } from 'react-router-dom';

import { useAuth } from '@/auth';
import { useReviewCount } from '@/hooks';

import { Icon, type IconName, Pill } from './ui';

export function Layout() {
  const { me, hasRole, signOut } = useAuth();
  const review = useReviewCount();
  const toReview = review.data?.total ?? 0;
  const items: { to: string; label: string; icon: IconName; badge?: React.ReactNode; show?: boolean }[] = [
    { to: '/', label: 'Pièces', icon: 'file' },
    { to: '/centre', label: 'Centre documentaire', icon: 'folder' },
    { to: '/revue', label: 'À valider', icon: 'check', badge: toReview ? <Pill tone="warn">{toReview}</Pill> : null },
    { to: '/import', label: 'Importer', icon: 'upload' },
    { to: '/paie', label: 'Import de paie', icon: 'users', badge: <Pill tone="restricted">RH</Pill>, show: hasRole('HR') },
  ];
  const initials = (me?.name ?? '?').split(/\s+/).map((w) => w[0]).slice(0, 2).join('').toUpperCase();

  return (
    <div className="shell">
      <aside className="sidebar">
        <div className="brand">
          <img src="/favicon.svg" alt="" />
          Pièces justificatives
        </div>
        <nav className="nav" aria-label="Navigation principale">
          {items.filter((i) => i.show !== false).map((i) => (
            <NavLink key={i.to} to={i.to} end={i.to === '/'} className={({ isActive }) => (isActive ? 'active' : '')}>
              <Icon name={i.icon} />
              {i.label}
              {i.badge ? <span className="badge">{i.badge}</span> : null}
            </NavLink>
          ))}
        </nav>
        <div className="user">
          <div className="avatar">{initials}</div>
          <div className="grow">
            <div style={{ fontWeight: 600 }}>{me?.name}</div>
            <div className="small muted">{me?.roles.join(' · ') || 'Lecture'}</div>
          </div>
          <button className="btn ghost sm" onClick={() => signOut()} title="Se déconnecter" aria-label="Se déconnecter">
            <Icon name="logout" size={16} />
          </button>
        </div>
      </aside>
      <main className="main">
        <Outlet />
      </main>
    </div>
  );
}
