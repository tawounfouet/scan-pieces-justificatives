import * as AuthSession from 'expo-auth-session';
import * as SecureStore from 'expo-secure-store';
import * as WebBrowser from 'expo-web-browser';
import { createContext, type ReactNode, useContext, useEffect, useState } from 'react';

import { API_URL, configureApi } from '@/api/client';

WebBrowser.maybeCompleteAuthSession();

// Entra ID is used when a client id is configured; otherwise the app runs in demo mode
// against a backend started with AUTH_MODE=dev.
const TENANT = process.env.EXPO_PUBLIC_ENTRA_TENANT_ID ?? '';
const CLIENT_ID = process.env.EXPO_PUBLIC_ENTRA_CLIENT_ID ?? '';
const API_SCOPE = process.env.EXPO_PUBLIC_API_SCOPE ?? ''; // e.g. api://<api-app-id>/access_as_user
export const ENTRA_ENABLED = !!(TENANT && CLIENT_ID && API_SCOPE);

const KEY = 'session.v1';

type Session = { accessToken: string; refreshToken?: string; expiresAt?: number; name: string; demo: boolean };

export type DemoProfile = { id: string; name: string; roles: string; description: string };
export const DEMO_PROFILES: DemoProfile[] = [
  { id: 'compta', name: 'Comptabilité', roles: 'Reviewer,Tech', description: 'Achats, frais, banque, ventes' },
  { id: 'rh', name: 'Ressources humaines', roles: 'HR', description: 'Paie et social uniquement' },
  { id: 'juridique', name: 'Juridique', roles: 'Legal', description: 'Contrats, juridique et corporate' },
];

type AuthState = {
  ready: boolean;
  session: Session | null;
  signInDemo: (profile: DemoProfile) => Promise<void>;
  signInEntra: () => Promise<void>;
  entraReady: boolean;
  signOut: () => Promise<void>;
};

const AuthContext = createContext<AuthState | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [ready, setReady] = useState(false);
  const [session, setSession] = useState<Session | null>(null);

  const discovery = AuthSession.useAutoDiscovery(
    ENTRA_ENABLED ? `https://login.microsoftonline.com/${TENANT}/v2.0` : 'https://login.microsoftonline.com/common/v2.0',
  );
  const redirectUri = AuthSession.makeRedirectUri({ scheme: 'scanpieces', path: 'auth' });
  const [request, , promptAsync] = AuthSession.useAuthRequest(
    { clientId: CLIENT_ID, scopes: ['openid', 'profile', 'offline_access', API_SCOPE], redirectUri, usePKCE: true },
    discovery,
  );

  async function save(next: Session | null) {
    setSession(next);
    if (next) await SecureStore.setItemAsync(KEY, JSON.stringify(next));
    else await SecureStore.deleteItemAsync(KEY);
  }

  useEffect(() => {
    SecureStore.getItemAsync(KEY)
      .then((raw) => setSession(raw ? (JSON.parse(raw) as Session) : null))
      .finally(() => setReady(true));
  }, []);

  useEffect(() => {
    configureApi({
      baseUrl: API_URL,
      getToken: async () => {
        if (!session) return null;
        if (session.demo || !session.expiresAt || session.expiresAt - Date.now() > 60_000) return session.accessToken;
        if (!session.refreshToken || !discovery) return session.accessToken;
        try {
          const refreshed = await AuthSession.refreshAsync(
            { clientId: CLIENT_ID, refreshToken: session.refreshToken, scopes: [API_SCOPE] },
            discovery,
          );
          const next = {
            ...session,
            accessToken: refreshed.accessToken,
            refreshToken: refreshed.refreshToken ?? session.refreshToken,
            expiresAt: Date.now() + (refreshed.expiresIn ?? 3600) * 1000,
          };
          await save(next);
          return next.accessToken;
        } catch {
          await save(null);
          return null;
        }
      },
      onUnauthorized: () => {
        if (session && !session.demo) save(null);
      },
    });
  }, [session, discovery]);

  async function signInDemo(profile: DemoProfile) {
    await save({ accessToken: `dev:${profile.id}:${profile.roles}:${encodeURIComponent(profile.name)}`, name: profile.name, demo: true });
  }

  async function signInEntra() {
    if (!discovery || !request) return;
    const result = await promptAsync();
    if (result.type !== 'success') return;
    const tokens = await AuthSession.exchangeCodeAsync(
      {
        clientId: CLIENT_ID,
        code: result.params.code,
        redirectUri,
        extraParams: { code_verifier: request.codeVerifier ?? '' },
      },
      discovery,
    );
    const claims = tokens.idToken ? JSON.parse(atob(tokens.idToken.split('.')[1].replace(/-/g, '+').replace(/_/g, '/'))) : {};
    await save({
      accessToken: tokens.accessToken,
      refreshToken: tokens.refreshToken,
      expiresAt: Date.now() + (tokens.expiresIn ?? 3600) * 1000,
      name: claims.name ?? 'Utilisateur',
      demo: false,
    });
  }

  return (
    <AuthContext.Provider
      value={{ ready, session, signInDemo, signInEntra, entraReady: !!request && !!discovery, signOut: () => save(null) }}>
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth(): AuthState {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth outside AuthProvider');
  return ctx;
}
