'use client';

import Link from 'next/link';
import { useState } from 'react';
import { formatDate, formatMoney, unwrap } from '@fasorent/api-client';
import { Alert, STATUS_LABEL, statusTone } from '@fasorent/ui';
import { useSession } from '@/lib/session';
import { useApi } from '@/lib/use-api';
import type { BookingSummary } from '@/lib/types';

export default function Bookings() {
  const { client } = useSession();
  const [as, setAs] = useState<'renter' | 'owner'>('renter');
  const { data, error, loading } = useApi(async () => {
    const r = await unwrap(client.GET('/api/v1/bookings', { params: { query: { as } } }));
    return ((r as unknown as { items?: BookingSummary[] }).items ?? r) as unknown as BookingSummary[];
  }, [client, as]);
  return (
    <>
      <h1>Réservations</h1>
      <div role="tablist" style={{ display: 'flex', gap: 8, marginBottom: 12 }}>
        <button
          role="tab"
          aria-selected={as === 'renter'}
          className={`fr-btn${as === 'renter' ? '' : ' fr-btn--secondary'}`}
          onClick={() => setAs('renter')}
        >
          Mes locations
        </button>
        <button
          role="tab"
          aria-selected={as === 'owner'}
          className={`fr-btn${as === 'owner' ? '' : ' fr-btn--secondary'}`}
          onClick={() => setAs('owner')}
        >
          Reçues
        </button>
      </div>
      {error && <Alert kind="error">{error}</Alert>}
      {loading && <p className="fr-muted">Chargement…</p>}
      {data && data.length === 0 && <p className="fr-muted">Aucune réservation pour l’instant.</p>}
      {data && data.length > 0 && (
        <div className="fr-table-wrap">
          <table className="fr-table">
            <thead>
              <tr>
                <th>Référence</th>
                <th>Bien</th>
                <th>Dates</th>
                <th>Montant</th>
                <th>Statut</th>
              </tr>
            </thead>
            <tbody>
              {data.map((b) => (
                <tr key={b.id}>
                  <td>
                    <Link href={`/compte/reservations/${b.id}`}>{b.reference}</Link>
                  </td>
                  <td>{b.items?.map((i) => i.title).join(', ')}</td>
                  <td>
                    {formatDate(b.startsAt)} → {formatDate(b.endsAt)}
                  </td>
                  <td>{formatMoney(b.totalAmount, b.currency)}</td>
                  <td>
                    <span
                      className={`fr-badge${statusTone(b.status) ? ` fr-badge--${statusTone(b.status)}` : ''}`}
                    >
                      {STATUS_LABEL[b.status] ?? b.status}
                    </span>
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
