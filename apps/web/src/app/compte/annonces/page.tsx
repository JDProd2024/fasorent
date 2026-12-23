'use client';

import Link from 'next/link';
import { formatMoney, unwrap } from '@fasorent/api-client';
import { Alert, Button, STATUS_LABEL, statusTone } from '@fasorent/ui';
import { useState } from 'react';
import { errorMessage, useSession } from '@/lib/session';
import { useApi } from '@/lib/use-api';
import type { ListingSummary } from '@/lib/types';

export default function MyListings() {
  const { client } = useSession();
  const [msg, setMsg] = useState<{ kind: 'ok' | 'error'; text: string } | null>(null);
  const { data, error, reload } = useApi(async () => {
    const r = await unwrap(client.GET('/api/v1/listings/mine', { params: { query: {} } }));
    return ((r as unknown as { items?: ListingSummary[] }).items ?? r) as unknown as ListingSummary[];
  }, [client]);

  async function submit(id: string) {
    setMsg(null);
    try {
      await unwrap(client.POST('/api/v1/listings/{id}/submit', { params: { path: { id } } }));
      setMsg({ kind: 'ok', text: 'Annonce envoyée en modération.' });
      await reload();
    } catch (e) {
      const text = errorMessage(e);
      setMsg({
        kind: 'error',
        text: /identit/i.test(text) ? `${text} : rendez-vous dans l’onglet Vérification.` : text,
      });
    }
  }

  return (
    <>
      <h1>Mes annonces</h1>
      <p>
        <Link className="fr-btn" href="/compte/annonces/nouvelle">
          Nouvelle annonce
        </Link>
      </p>
      {(error || msg) && <Alert kind={msg?.kind ?? 'error'}>{msg?.text ?? error}</Alert>}
      {data?.length === 0 && <p className="fr-muted">Vous n’avez pas encore d’annonce.</p>}
      {data && data.length > 0 && (
        <div className="fr-table-wrap">
          <table className="fr-table">
            <thead>
              <tr>
                <th>Titre</th>
                <th>Prix</th>
                <th>Statut</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {data.map((l) => (
                <tr key={l.id}>
                  <td>{l.title}</td>
                  <td>{formatMoney(l.price.amount, l.price.currency)}</td>
                  <td>
                    <span
                      className={`fr-badge${statusTone(l.status ?? '') ? ` fr-badge--${statusTone(l.status ?? '')}` : ''}`}
                    >
                      {STATUS_LABEL[l.status ?? ''] ?? l.status}
                    </span>
                  </td>
                  <td>
                    {l.status === 'DRAFT' || l.status === 'REJECTED' ? (
                      <Button variant="secondary" onClick={() => void submit(l.id)}>
                        Soumettre
                      </Button>
                    ) : l.status === 'PUBLISHED' ? (
                      <Link href={`/annonces/${l.id}`}>Voir</Link>
                    ) : null}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </>
  );
}
