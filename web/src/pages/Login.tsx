import { useState } from 'react';

import { DEMO_PROFILES, ENTRA_ENABLED, useAuth } from '@/auth';
import { ErrorBox, Logo } from '@/components/ui';
import { DEMO } from '@/env';

export function Login() {
  const { signInDemo, signInEntra } = useAuth();
  const [error, setError] = useState<unknown>(null);

  return (
    <div className="login">
      <div className="card stack">
        <div className="row">
          <Logo size={36} />
          <div>
            <h1 style={{ fontSize: 20, lineHeight: '28px' }}>Pièces justificatives</h1>
            <div className="muted">Scanner, importer, vérifier et diffuser vos pièces</div>
          </div>
        </div>
        {ENTRA_ENABLED ? (
          <button className="btn primary" onClick={() => signInEntra().catch(setError)} style={{ minHeight: 44 }}>
            Se connecter avec Microsoft
          </button>
        ) : (
          <>
            <div className="notice small">
              {DEMO
                ? 'Démo interactive : l’API est simulée dans votre navigateur, avec des pièces fictives. Rien n’est enregistré. Choisissez un profil : chacun voit des pièces différentes.'
                : 'Mode démo : le backend doit tourner avec AUTH_MODE=dev. Choisissez un profil.'}
            </div>
            {DEMO_PROFILES.map((p) => (
              <button key={p.id} className="profile" onClick={() => signInDemo(p).catch(setError)}>
                <strong>{p.name}</strong>
                <span className="small muted">{p.description}</span>
              </button>
            ))}
          </>
        )}
        <ErrorBox error={error} />
      </div>
    </div>
  );
}
