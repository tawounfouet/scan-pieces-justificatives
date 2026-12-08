import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter, MemoryRouter, Navigate, Route, Routes } from 'react-router-dom';

import { AuthProvider, useAuth } from './auth';
import { Layout } from './components/Layout';
import { DEMO } from './env';
import { setupPwa } from './pwa';
import { Loading } from './components/ui';
import { Centre } from './pages/Centre';
import { Dossiers } from './pages/Dossiers';
import { Import } from './pages/Import';
import { Login } from './pages/Login';
import { Paie } from './pages/Paie';
import { Piece } from './pages/Piece';
import { Pieces } from './pages/Pieces';
import { Revue } from './pages/Revue';
import './styles.css';

const queryClient = new QueryClient({
  defaultOptions: { queries: { retry: 1, refetchOnWindowFocus: false } },
});

function App() {
  const { ready, me, hasRole } = useAuth();
  if (!ready) return <Loading label="Connexion…" />;
  if (!me) return <Login />;
  return (
    <Routes>
      <Route element={<Layout />}>
        <Route index element={<Pieces />} />
        <Route path="centre" element={<Centre />} />
        <Route path="revue" element={<Revue />} />
        <Route path="revue/:id" element={<Revue />} />
        <Route path="import" element={<Import />} />
        <Route path="paie" element={hasRole('HR') ? <Paie /> : <Navigate to="/" replace />} />
        <Route path="pieces/:id" element={<Piece />} />
        <Route path="dossiers" element={<Dossiers />} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Route>
    </Routes>
  );
}

// The demo is published as a page inside a frame that keeps no URL path: routes live in memory.
const Router = DEMO ? MemoryRouter : BrowserRouter;

async function start() {
  setupPwa();
  // Written out (not via DEMO) so normal builds drop the demo code entirely.
  if (import.meta.env.VITE_DEMO === 'true') (await import('./demo/server')).installDemoApi();
  createRoot(document.getElementById('root')!).render(
    <StrictMode>
      <QueryClientProvider client={queryClient}>
        <Router>
          <AuthProvider>
            <App />
          </AuthProvider>
        </Router>
      </QueryClientProvider>
    </StrictMode>,
  );
}

start();
