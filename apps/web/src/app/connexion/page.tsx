'use client';

import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { Suspense, useState, type FormEvent } from 'react';
import { Alert, Button, Field } from '@fasorent/ui';
import { errorMessage, useSession } from '@/lib/session';

function LoginForm() {
  const { login, verifyMfa } = useSession();
  const router = useRouter();
  const next = useSearchParams().get('suite');
  const target = next && next.startsWith('/') && !next.startsWith('//') ? next : '/compte';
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
      router.push(target);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={submit} className="fr-panel" style={{ maxWidth: 420 }} noValidate>
      <h1>Connexion</h1>
      {mfaToken ? (
        <Field
          label="Code de votre application d’authentification"
          name="code"
          inputMode="numeric"
          autoComplete="one-time-code"
          pattern="\d{6}"
          required
        />
      ) : (
        <>
          <Field
            label="Téléphone"
            name="phone"
            type="tel"
            autoComplete="tel"
            placeholder="70 12 34 56"
            required
          />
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
      <p>
        Pas encore de compte ? <Link href="/inscription">Inscription</Link>
      </p>
    </form>
  );
}

export default function LoginPage() {
  return (
    <Suspense>
      <LoginForm />
    </Suspense>
  );
}
