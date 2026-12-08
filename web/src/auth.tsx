import type { IPublicClientApplication } from '@azure/msal-browser';
import { useQueryClient } from '@tanstack/react-query';
import { createContext, type ReactNode, useContext, useEffect, useState } from 'react';

import { api, ApiError, configureApi, type Me } from '@core/client';

// Entra ID is used when a client id is configured; otherwise the app runs in demo mode
// against a backend started with AUTH_MODE=dev, exactly like the mobile app.
const env = import.meta.env;
const TENANT = env.VITE_ENTRA_TENANT_ID ?? '';
const CLIENT_ID = env.VITE_ENTRA_CLIENT_ID ?? '';
const API_SCOPE = env.VITE_API_SCOPE ?? '';
export const ENTRA_ENABLED = !!(TENANT && CLIENT_ID && API_SCOPE);
export const API_URL = (env.VITE_API_URL ?? 'http://localhost:8000').replace(/\/$/, '');

const DEMO_KEY = 'scan.demo.v1';
const ME_KEY = 'scan.me.v1'; // last profile seen, so the installed app opens offline on its own screens

export type DemoProfile = { id: string; name: string; roles: string; description: string };
export const DEMO_PROFILES: DemoProfile[] = [
  { id: 'compta', name: 'Comptabilité', roles: 'Reviewer,Tech', description: 'Achats, frais, banque, ventes' },
  { id: 'rh', name: 'Ressources humaines', roles: 'HR', description: 'Paie et social uniquement' },
  { id: 'juridique', name: 'Juridique', roles: 'Legal', description: 'Contrats, juridique et corporate' },
];

type AuthState = {
  ready: boolean;
  me: Me | null;
  hasRole: (role: string) => boolean;
  signInDemo: (p: DemoProfile) => Promise<void>;
  signInEntra: () => Promise<void>;
  signOut: () => Promise<void>;
};

const Ctx = createContext<AuthState | null>(null);

let msal: IPublicClientApplication | null = null;
let demoToken: string | null = null;
let init: Promise<void> | null = null; // once per page load, even under StrictMode

async function initAuth() {
  demoToken = readDemo();
  if (demoToken || !ENTRA_ENABLED) return;
  // MSAL is loaded only when Entra ID is configured, so demo builds stay small.
  const { createStandardPublicClientApplication } = await import('@azure/msal-browser');
  const app = await createStandardPublicClientApplication({
    auth: { clientId: CLIENT_ID, authority: `https://login.microsoftonline.com/${TENANT}`, redirectUri: window.location.origin },
    cache: { cacheLocation: 'sessionStorage' },
  });
  const result = await app.handleRedirectPromise();
  if (result?.account) app.setActiveAccount(result.account);
  msal = app;
}

function readDemo(): string | null {
  try {
    return localStorage.getItem(DEMO_KEY);
  } catch {
    return null;
  }
}

function readCachedMe(): Me | null {
  try {
    const raw = localStorage.getItem(ME_KEY);
    return raw ? (JSON.parse(raw) as Me) : null;
  } catch {
    return null;
  }
}

async function getToken(): Promise<string | null> {
  if (demoToken) return demoToken;
  if (!msal) return null;
  const account = msal.getActiveAccount() ?? msal.getAllAccounts()[0];
  if (!account) return null;
  try {
    const r = await msal.acquireTokenSilent({ scopes: [API_SCOPE], account });
    return r.accessToken;
  } catch (e) {
    if ((e as { name?: string }).name === 'InteractionRequiredAuthError') await msal.acquireTokenRedirect({ scopes: [API_SCOPE], account });
    return null;
  }
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const [ready, setReady] = useState(false);
  const [me, setMe] = useState<Me | null>(null);
  const queryClient = useQueryClient(); // cleared on every sign-in/out so no data leaks between profiles

  async function loadMe() {
    try {
      const m = await api.me();
      setMe(m);
      try {
        localStorage.setItem(ME_KEY, JSON.stringify(m));
      } catch {
        // storage unavailable: offline start will show the login screen
      }
    } catch (e) {
      // Network down (status 0): keep the last known profile; the API still checks every call.
      const cached = e instanceof ApiError && e.status === 0 ? readCachedMe() : null;
      setMe(cached);
    }
  }

  useEffect(() => {
    configureApi({
      baseUrl: API_URL,
      getToken,
      onUnauthorized: () => {
        demoToken = null;
        setMe(null);
      },
    });
    init ??= initAuth();
    init
      .then(async () => {
        if (demoToken || msal?.getAllAccounts().length) await loadMe();
      })
      .finally(() => setReady(true));
  }, []);

  const value: AuthState = {
    ready,
    me,
    hasRole: (role) => !!me?.roles.includes(role),
    async signInDemo(p) {
      queryClient.clear();
      demoToken = `dev:${p.id}:${p.roles}:${encodeURIComponent(p.name)}`; // headers are ASCII-only
      try {
        localStorage.setItem(DEMO_KEY, demoToken);
      } catch {
        // private browsing: the session lasts until the tab closes
      }
      await loadMe();
    },
    async signInEntra() {
      if (!msal) return;
      await msal.loginRedirect({ scopes: ['openid', 'profile', API_SCOPE] });
    },
    async signOut() {
      demoToken = null;
      queryClient.clear();
      try {
        localStorage.removeItem(DEMO_KEY);
        localStorage.removeItem(ME_KEY);
      } catch {
        // ignore
      }
      setMe(null);
      if (msal?.getActiveAccount()) await msal.logoutRedirect();
    },
  };

  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useAuth(): AuthState {
  const v = useContext(Ctx);
  if (!v) throw new Error('useAuth outside AuthProvider');
  return v;
}
