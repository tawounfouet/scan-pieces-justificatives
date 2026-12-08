import { useQueryClient } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { NavLink, Outlet } from 'react-router-dom';

import { useAuth } from '@/auth';
import { IS_DESKTOP, useDesktopSync } from '@/desktop';
import { DEMO } from '@/env';
import { useReviewCount } from '@/hooks';
import { useApiUnreachable, useAppBadge, useInstall, useOnline } from '@/pwa';

import { Icon, type IconName, Logo, Pill } from './ui';

export function Layout() {
  const { me, hasRole, signOut } = useAuth();
  const review = useReviewCount();
  const toReview = review.data?.total ?? 0;
  const { canInstall, install } = useInstall();
  const online = useOnline();
  const unreachable = useApiUnreachable();
  const qc = useQueryClient();
  // Server down while the network is up (VPN, restart): try again quietly every 15 s.
  useEffect(() => {
    if (!online || !unreachable) return;
    const t = setInterval(() => qc.refetchQueries({ type: 'active' }), 15_000);
    return () => clearInterval(t);
  }, [online, unreachable, qc]);
  useAppBadge(toReview);
  useDesktopSync();
  const items: { to: string; label: string; icon: IconName; badge?: React.ReactNode; show?: boolean }[] = [
    { to: '/', label: 'Pièces', icon: 'file' },
    { to: '/centre', label: 'Centre documentaire', icon: 'folder' },
    { to: '/revue', label: 'À valider', icon: 'check', badge: toReview ? <Pill tone="warn">{toReview}</Pill> : null },
    { to: '/import', label: 'Importer', icon: 'upload' },
    { to: '/paie', label: 'Import de paie', icon: 'users', badge: <Pill tone="restricted">RH</Pill>, show: hasRole('HR') },
    { to: '/dossiers', label: 'Dossiers surveillés', icon: 'eye', show: IS_DESKTOP },
  ];
  const initials = (me?.name ?? '?').split(/\s+/).map((w) => w[0]).slice(0, 2).join('').toUpperCase();

  return (
    <div className="shell">
      <aside className="sidebar">
        <div className="brand">
          <Logo />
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
        {canInstall ? (
          <button className="install" onClick={install} title="Ouvrir l’app dans sa propre fenêtre, avec son icône dans la barre des tâches ou le Dock">
            <Icon name="download" size={16} />
            Installer l’application
          </button>
        ) : null}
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
        {!online || unreachable ? (
          <div className="offline-banner" role="status">
            <Icon name="alert" size={16} />
            <span className="grow">
              {!online ? 'Hors ligne' : 'Serveur injoignable'} : les pièces ne peuvent pas être chargées ni envoyées. La page se met à jour dès le retour du réseau.
            </span>
            {online ? <button className="btn sm" onClick={() => qc.refetchQueries({ type: 'active' })}>Réessayer</button> : null}
          </div>
        ) : null}
        {DEMO ? (
          <div className="demo-banner">
            <strong>Démo</strong> Pièces fictives, API simulée dans le navigateur : vos actions fonctionnent mais rien n’est enregistré. Déconnectez-vous pour changer de profil et comparer les droits (compta, RH, juridique).
          </div>
        ) : null}
        <Outlet />
      </main>
      <Toasts />
    </div>
  );
}

function Toasts() {
  const [items, setItems] = useState<{ id: number; text: string }[]>([]);
  useEffect(() => {
    function onToast(e: Event) {
      const id = Date.now() + Math.random();
      setItems((l) => [...l, { id, text: (e as CustomEvent<string>).detail }]);
      setTimeout(() => setItems((l) => l.filter((t) => t.id !== id)), 4000);
    }
    window.addEventListener('app-toast', onToast);
    return () => window.removeEventListener('app-toast', onToast);
  }, []);
  return (
    <div className="toasts" role="status" aria-live="polite">
      {items.map((t) => <div key={t.id} className="toast">{t.text}</div>)}
    </div>
  );
}
