'use client';

import { useRouter } from 'next/navigation';
import { useState, type FormEvent } from 'react';
import { Alert, Button, Field } from '@fasorent/ui';
import { errorMessage, useSession } from '@/lib/session';

export default function Login() {
  const { login, verifyMfa } = useSession();
  const router = useRouter();
  const [mfaToken, setMfaToken] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    setBusy(true);
    setError(null);
    try {
      if (mfaToken) await verifyMfa(mfaToken, String(f.get('code')));
      else {
        const r = await login(String(f.get('phone')), String(f.get('password')));
        if (r.mfaToken) return setMfaToken(r.mfaToken);
      }
      router.replace('/');
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={submit} className="fr-panel" style={{ maxWidth: 420, margin: '0 auto' }}>
      <h1>Back-office</h1>
      <p className="fr-muted">Accès réservé à l’équipe FasoRent. Chaque action est journalisée.</p>
      {mfaToken ? (
        <Field
          label="Code d’authentification"
          name="code"
          inputMode="numeric"
          autoComplete="one-time-code"
          pattern="\d{6}"
          required
        />
      ) : (
        <>
          <Field label="Téléphone" name="phone" type="tel" autoComplete="username" required />
          <Field
            label="Mot de passe"
            name="password"
            type="password"
            autoComplete="current-password"
            required
          />
        </>
      )}
      {error && <Alert kind="error">{error}</Alert>}
      <Button type="submit" disabled={busy} style={{ width: '100%' }}>
        {mfaToken ? 'Valider' : 'Se connecter'}
      </Button>
    </form>
  );
}
