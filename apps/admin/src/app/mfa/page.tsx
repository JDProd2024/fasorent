'use client';

import { useRouter } from 'next/navigation';
import { useState, type FormEvent } from 'react';
import { unwrap } from '@fasorent/api-client';
import { Alert, Button, Field } from '@fasorent/ui';
import { errorMessage, useSession } from '@/lib/session';

/** Rôles sensibles (§14.1) : second facteur obligatoire, activé ici dès la première connexion. */
export default function Mfa() {
  const { client, me, elevate } = useSession();
  const router = useRouter();
  const [secret, setSecret] = useState<{ secret: string; otpauthUrl: string } | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function start() {
    setError(null);
    try {
      setSecret(
        (await unwrap(client.POST('/api/v1/auth/mfa/setup'))) as unknown as {
          secret: string;
          otpauthUrl: string;
        },
      );
    } catch (e) {
      setError(errorMessage(e));
    }
  }

  async function enable(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const code = String(new FormData(e.currentTarget).get('code'));
    try {
      await unwrap(client.POST('/api/v1/auth/mfa/enable', { body: { code } }));
      await elevate();
      router.replace('/');
    } catch (err) {
      setError(errorMessage(err));
    }
  }

  if (me?.mfa.enabled)
    return (
      <Alert>
        Votre second facteur est actif : reconnectez-vous et saisissez le code de votre application.
      </Alert>
    );
  return (
    <section className="fr-panel" style={{ maxWidth: 520, margin: '0 auto' }}>
      <h1>Second facteur obligatoire</h1>
      <p>
        Votre rôle donne accès à des données sensibles. Installez une application d’authentification (Google
        Authenticator, Aegis, 2FAS…), puis :
      </p>
      {!secret ? (
        <Button onClick={() => void start()}>Générer mon code secret</Button>
      ) : (
        <form onSubmit={enable}>
          <p>
            Ajoutez ce compte dans l’application avec la clé :{' '}
            <code style={{ wordBreak: 'break-all' }}>{secret.secret}</code>
          </p>
          <p className="fr-muted" style={{ wordBreak: 'break-all' }}>
            ou le lien : {secret.otpauthUrl}
          </p>
          <Field label="Premier code affiché" name="code" inputMode="numeric" pattern="\d{6}" required />
          <Button type="submit">Activer</Button>
        </form>
      )}
      {error && <Alert kind="error">{error}</Alert>}
    </section>
  );
}
