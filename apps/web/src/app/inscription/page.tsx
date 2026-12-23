'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState, type FormEvent } from 'react';
import { unwrap } from '@fasorent/api-client';
import { Alert, Button, Field } from '@fasorent/ui';
import { errorMessage, useSession } from '@/lib/session';

/** Inscription en deux temps (§8.1) : compte, puis code reçu par SMS. */
export default function SignUpPage() {
  const { client, login } = useSession();
  const router = useRouter();
  const [step, setStep] = useState<'form' | 'otp'>('form');
  const [creds, setCreds] = useState<{ phone: string; password: string } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function register(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const body = {
      phone: String(f.get('phone')),
      password: String(f.get('password')),
      displayName: String(f.get('displayName')),
      acceptTerms: f.get('acceptTerms') === 'on',
    };
    setBusy(true);
    setError(null);
    try {
      await unwrap(client.POST('/api/v1/auth/register', { body }));
      setCreds({ phone: body.phone, password: body.password });
      setStep('otp');
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  async function verify(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const code = String(new FormData(e.currentTarget).get('code'));
    setBusy(true);
    setError(null);
    try {
      await unwrap(client.POST('/api/v1/auth/verify-phone', { body: { phone: creds!.phone, code } }));
      await login(creds!.phone, creds!.password);
      router.push('/compte');
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  return step === 'form' ? (
    <form onSubmit={register} className="fr-panel" style={{ maxWidth: 460 }}>
      <h1>Créer un compte</h1>
      <p className="fr-muted">Un seul compte pour louer et pour proposer vos biens.</p>
      <Field label="Nom affiché" name="displayName" autoComplete="name" required minLength={2} />
      <Field
        label="Téléphone"
        name="phone"
        type="tel"
        autoComplete="tel"
        placeholder="70 12 34 56"
        hint="Un code de vérification vous sera envoyé par SMS."
        required
      />
      <Field
        label="Mot de passe"
        name="password"
        type="password"
        autoComplete="new-password"
        minLength={8}
        hint="8 caractères au moins."
        required
      />
      <label style={{ display: 'flex', gap: 8, margin: '8px 0 16px' }}>
        <input type="checkbox" name="acceptTerms" required />{' '}
        <span>
          J’accepte les <Link href="/conditions">conditions d’utilisation</Link> et la{' '}
          <Link href="/confidentialite">politique de confidentialité</Link>.
        </span>
      </label>
      {error && <Alert kind="error">{error}</Alert>}
      <Button type="submit" disabled={busy} style={{ width: '100%' }}>
        Continuer
      </Button>
    </form>
  ) : (
    <form onSubmit={verify} className="fr-panel" style={{ maxWidth: 460 }}>
      <h1>Vérifiez votre téléphone</h1>
      <p>Saisissez le code à 6 chiffres reçu par SMS au {creds?.phone}.</p>
      <Field
        label="Code reçu"
        name="code"
        inputMode="numeric"
        autoComplete="one-time-code"
        pattern="\d{6}"
        required
      />
      {error && <Alert kind="error">{error}</Alert>}
      <Button type="submit" disabled={busy} style={{ width: '100%' }}>
        Valider
      </Button>
    </form>
  );
}
