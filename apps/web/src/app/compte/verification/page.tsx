'use client';

import { useState, type FormEvent } from 'react';
import { unwrap } from '@fasorent/api-client';
import { Alert, Button, SelectField, STATUS_LABEL, statusTone } from '@fasorent/ui';
import { errorMessage, useSession } from '@/lib/session';
import { uploadFile } from '@/lib/upload';
import { useApi } from '@/lib/use-api';

interface Verification {
  id: string;
  kind: string;
  status: string;
  reason?: string | null;
  createdAt: string;
}

/** Vérification d'identité (§8.1, A-21) : pièces privées, jamais publiques, revue par l'équipe. */
export default function VerificationPage() {
  const { client } = useSession();
  const [msg, setMsg] = useState<{ kind: 'ok' | 'error'; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const { data, reload } = useApi(
    async () => (await unwrap(client.GET('/api/v1/verifications/me'))) as unknown as Verification[],
    [client],
  );

  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const docKind = String(f.get('docKind'));
    const front = f.get('front') as File;
    const selfie = f.get('selfie') as File;
    setBusy(true);
    setMsg(null);
    try {
      const documents = [{ kind: docKind, mediaId: await uploadFile(client, front, 'DOCUMENT') }];
      if (selfie?.size)
        documents.push({ kind: 'selfie', mediaId: await uploadFile(client, selfie, 'DOCUMENT') });
      await unwrap(client.POST('/api/v1/verifications', { body: { kind: 'IDENTITY', documents } }));
      setMsg({ kind: 'ok', text: 'Dossier envoyé. Vous serez notifié de la décision.' });
      await reload();
    } catch (err) {
      setMsg({ kind: 'error', text: errorMessage(err) });
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <h1>Vérification d’identité</h1>
      <p className="fr-muted">
        Nécessaire pour publier une annonce et pour certaines réservations. Vos documents restent privés et
        sont supprimés à échéance.
      </p>
      {data?.map((v) => (
        <p key={v.id}>
          {v.kind === 'IDENTITY' ? 'Identité' : 'Entreprise'} :{' '}
          <span className={`fr-badge${statusTone(v.status) ? ` fr-badge--${statusTone(v.status)}` : ''}`}>
            {STATUS_LABEL[v.status] ?? v.status}
          </span>
          {v.reason && <span className="fr-muted"> · {v.reason}</span>}
        </p>
      ))}
      <form onSubmit={submit} className="fr-panel" style={{ maxWidth: 520 }}>
        <SelectField label="Pièce" name="docKind" defaultValue="cni">
          <option value="cni">Carte nationale d’identité</option>
          <option value="passeport">Passeport</option>
          <option value="carte_consulaire">Carte consulaire</option>
          <option value="permis">Permis de conduire</option>
        </SelectField>
        <div className="fr-field">
          <label htmlFor="front">Photo de la pièce</label>
          <input id="front" name="front" type="file" accept="image/jpeg,image/png,application/pdf" required />
        </div>
        <div className="fr-field">
          <label htmlFor="selfie">Photo de vous (facultatif)</label>
          <input id="selfie" name="selfie" type="file" accept="image/jpeg,image/png" capture="user" />
        </div>
        {msg && <Alert kind={msg.kind}>{msg.text}</Alert>}
        <Button type="submit" disabled={busy}>
          Envoyer le dossier
        </Button>
      </form>
    </>
  );
}
