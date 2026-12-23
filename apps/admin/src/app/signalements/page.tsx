'use client';

import { formatDate, unwrap } from '@fasorent/api-client';
import { Alert } from '@fasorent/ui';
import { JustifiedAction } from '@/components/Justify';
import { useAct } from '@/lib/act';
import { useSession } from '@/lib/session';
import { useApi } from '@/lib/use-api';

interface Report {
  id: string;
  targetType: string;
  targetId: string;
  reason: string;
  details?: string | null;
  status: string;
  createdAt: string;
  sameTarget: number;
}

const ACTIONS: ['DISMISS' | 'HIDE' | 'WARN' | 'SUSPEND', string][] = [
  ['DISMISS', 'Classer'],
  ['HIDE', 'Masquer le contenu'],
  ['WARN', 'Avertir'],
  ['SUSPEND', 'Suspendre'],
];

export default function Reports() {
  const { client } = useSession();
  const { data, error, reload } = useApi(
    async () =>
      (await unwrap(client.GET('/api/v1/admin/reports', { params: { query: {} } }))) as unknown as Report[],
    [client],
  );
  const { msg, act } = useAct(reload);
  return (
    <>
      <h1>Signalements</h1>
      {(error || msg) && <Alert kind={msg?.kind ?? 'error'}>{msg?.text ?? error}</Alert>}
      {data?.length === 0 && <p className="fr-muted">Aucun signalement ouvert.</p>}
      {data?.map((r) => (
        <article key={r.id} className="fr-panel" style={{ marginBottom: 12 }}>
          <p>
            <strong>{r.targetType}</strong> {r.targetId.slice(0, 8)}… · motif : {r.reason} ·{' '}
            {formatDate(r.createdAt, { time: true })}
            {r.sameTarget > 1 && (
              <span className="fr-badge fr-badge--warn"> {r.sameTarget} signalements</span>
            )}
          </p>
          {r.details && <p>{r.details}</p>}
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            {ACTIONS.map(([action, label]) => (
              <JustifiedAction
                key={action}
                label={label}
                variant={action === 'SUSPEND' ? 'danger' : 'secondary'}
                onConfirm={(justification) =>
                  act('Décision enregistrée.', () =>
                    unwrap(
                      client.POST('/api/v1/admin/reports/{id}/decide', {
                        params: { path: { id: r.id } },
                        body: { action, justification },
                      }),
                    ),
                  )
                }
              />
            ))}
          </div>
        </article>
      ))}
    </>
  );
}
