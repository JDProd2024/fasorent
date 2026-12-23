'use client';

import { useState } from 'react';
import { formatDate, unwrap } from '@fasorent/api-client';
import { Alert, Button } from '@fasorent/ui';
import { JustifiedAction } from '@/components/Justify';
import { useAct } from '@/lib/act';
import { useSession } from '@/lib/session';
import { useApi } from '@/lib/use-api';

interface Verification {
  id: string;
  kind: string;
  status: string;
  createdAt: string;
  user?: { id: string; userProfile?: { displayName: string } | null } | null;
}

interface Detail {
  documents?: { kind: string; url: string; mimeType: string }[];
}

/** Revue d'identité (§8.1) : chaque consultation de pièce est journalisée par l'API. */
export default function Verifications() {
  const { client } = useSession();
  const [open, setOpen] = useState<Record<string, Detail>>({});
  const { data, error, reload } = useApi(
    async () => (await unwrap(client.GET('/api/v1/admin/verifications/queue'))) as unknown as Verification[],
    [client],
  );
  const { msg, act } = useAct(reload);
  return (
    <>
      <h1>Vérifications d’identité</h1>
      {(error || msg) && <Alert kind={msg?.kind ?? 'error'}>{msg?.text ?? error}</Alert>}
      {data?.length === 0 && <p className="fr-muted">Aucun dossier en attente.</p>}
      {data?.map((v) => (
        <article key={v.id} className="fr-panel" style={{ marginBottom: 12 }}>
          <p>
            <strong>{v.user?.userProfile?.displayName ?? 'Compte'}</strong> ·{' '}
            {v.kind === 'IDENTITY' ? 'identité' : 'entreprise'} · déposé le {formatDate(v.createdAt)}
          </p>
          {open[v.id] ? (
            <ul>
              {open[v.id]!.documents?.map((d) => (
                <li key={d.url}>
                  <a href={d.url} target="_blank" rel="noreferrer">
                    {d.kind}
                  </a>
                </li>
              ))}
            </ul>
          ) : (
            <Button
              variant="secondary"
              onClick={() =>
                void unwrap(
                  client.GET('/api/v1/admin/verifications/{id}', { params: { path: { id: v.id } } }),
                ).then((d) => setOpen((o) => ({ ...o, [v.id]: d as unknown as Detail })))
              }
            >
              Consulter les pièces (journalisé)
            </Button>
          )}
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginTop: 8 }}>
            <JustifiedAction
              label="Valider"
              onConfirm={(justification) =>
                act('Identité validée.', () =>
                  unwrap(
                    client.POST('/api/v1/admin/verifications/{id}/review', {
                      params: { path: { id: v.id } },
                      body: { status: 'VERIFIED', justification },
                    }),
                  ),
                )
              }
            />
            <JustifiedAction
              label="Refuser"
              variant="danger"
              onConfirm={(justification) =>
                act('Dossier refusé.', () =>
                  unwrap(
                    client.POST('/api/v1/admin/verifications/{id}/review', {
                      params: { path: { id: v.id } },
                      body: { status: 'REFUSED', justification, reason: justification } as never,
                    }),
                  ),
                )
              }
            />
          </div>
        </article>
      ))}
    </>
  );
}
