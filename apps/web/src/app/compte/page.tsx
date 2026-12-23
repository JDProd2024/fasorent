'use client';

import Link from 'next/link';
import { formatMoney, unwrap } from '@fasorent/api-client';
import { Alert, Stat } from '@fasorent/ui';
import { useSession } from '@/lib/session';
import { useApi } from '@/lib/use-api';
import type { BookingSummary } from '@/lib/types';

export default function Dashboard() {
  const { me, client } = useSession();
  const { data, error } = useApi(async () => {
    const [asRenter, asOwner, balance] = await Promise.all([
      unwrap(client.GET('/api/v1/bookings', { params: { query: { as: 'renter' } } })),
      unwrap(client.GET('/api/v1/bookings', { params: { query: { as: 'owner' } } })),
      unwrap(client.GET('/api/v1/earnings/balance', { params: { query: {} } })).catch(() => null),
    ]);
    const items = (x: unknown) =>
      ((x as { items?: BookingSummary[] }).items ?? (x as BookingSummary[])) as BookingSummary[];
    return {
      renter: items(asRenter),
      owner: items(asOwner),
      balance: balance as { balance: number; available: number } | null,
    };
  }, [client]);
  const open = (l: BookingSummary[]) =>
    l.filter((b) => !['COMPLETED', 'CANCELLED', 'EXPIRED', 'REJECTED'].includes(b.status)).length;
  return (
    <>
      <h1>Bonjour {me?.profile?.displayName}</h1>
      {error && <Alert kind="error">{error}</Alert>}
      {data && (
        <div className="fr-stats">
          <Stat label="Mes locations en cours" value={open(data.renter)} />
          <Stat label="Réservations reçues en cours" value={open(data.owner)} />
          <Stat label="Revenus au grand livre" value={formatMoney(data.balance?.balance ?? 0)} />
          <Stat label="Disponible au versement" value={formatMoney(data.balance?.available ?? 0)} />
        </div>
      )}
      <p style={{ marginTop: 24, display: 'flex', gap: 8, flexWrap: 'wrap' }}>
        <Link className="fr-btn" href="/recherche">
          Louer un bien
        </Link>
        <Link className="fr-btn fr-btn--secondary" href="/compte/annonces/nouvelle">
          Proposer un bien
        </Link>
      </p>
    </>
  );
}
