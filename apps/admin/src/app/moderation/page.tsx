'use client';

import { formatDate, formatMoney, unwrap } from '@fasorent/api-client';
import { Alert, Button } from '@fasorent/ui';
import { JustifiedAction } from '@/components/Justify';
import { useAct } from '@/lib/act';
import { useSession } from '@/lib/session';
import { useApi } from '@/lib/use-api';
import type { ListingSummary } from '@/lib/types';

interface Item extends ListingSummary {
  submittedAt?: string;
}

/** File de modération (§3.5) : plus ancienne soumission d'abord. */
export default function Moderation() {
  const { client } = useSession();
  // File complète, par pages de 100 (plus ancienne soumission d'abord).
  const { data, error, reload } = useApi(async () => {
    const all: Item[] = [];
    let cursor: string | undefined;
    do {
      const page = (await unwrap(
        client.GET('/api/v1/moderation/listings', {
          params: { query: { limit: 100, ...(cursor ? { cursor } : {}) } },
        }),
      )) as unknown as { items: Item[]; nextCursor: string | null };
      all.push(...page.items);
      cursor = page.nextCursor ?? undefined;
    } while (cursor && all.length < 1000);
    return all;
  }, [client]);
  const { msg, act } = useAct(reload);
  return (
    <>
      <h1>Modération des annonces{data ? ` · ${data.length} en attente` : ''}</h1>
      {(error || msg) && <Alert kind={msg?.kind ?? 'error'}>{msg?.text ?? error}</Alert>}
      {data?.length === 0 && <p className="fr-muted">File vide.</p>}
      {data?.map((l) => (
        <article key={l.id} className="fr-panel" style={{ marginBottom: 12 }} data-testid="moderation-item">
          <h2 style={{ marginTop: 0 }}>{l.title}</h2>
          <p className="fr-muted">
            {l.category?.name} · {l.location.city} · {formatMoney(l.price.amount, l.price.currency)} · proposé
            par {l.owner.name}
            {l.submittedAt && ` · soumis le ${formatDate(l.submittedAt, { time: true })}`}
          </p>
          {l.cover && (
            <img
              src={l.cover.url}
              alt=""
              width={240}
              height={180}
              style={{ objectFit: 'cover', borderRadius: 8 }}
            />
          )}
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginTop: 8 }}>
            <Button
              onClick={() =>
                void act('Annonce publiée.', () =>
                  unwrap(
                    client.POST('/api/v1/moderation/listings/{id}/approve', {
                      params: { path: { id: l.id } },
                      body: {},
                    }),
                  ),
                )
              }
            >
              Publier
            </Button>
            <JustifiedAction
              label="Refuser"
              variant="danger"
              onConfirm={(reason) =>
                act('Annonce refusée.', () =>
                  unwrap(
                    client.POST('/api/v1/moderation/listings/{id}/refuse', {
                      params: { path: { id: l.id } },
                      body: { reason },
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
