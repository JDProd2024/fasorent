'use client';

import { formatDate, formatMoney, unwrap } from '@fasorent/api-client';
import { Alert, Stat, STATUS_LABEL } from '@fasorent/ui';
import { useSession } from '@/lib/session';
import { useApi } from '@/lib/use-api';

interface Balance {
  currency: string;
  balance: number;
  heldForOngoingRentals: number;
  pendingPayouts: number;
  available: number;
  commissionDue: number;
}

interface Payout {
  id: string;
  amount: number;
  status: string;
  createdAt: string;
}

/** Revenus lus au grand livre (§6.5) ; aucun solde « portefeuille » dépensable (A-17). */
export default function Earnings() {
  const { client } = useSession();
  const { data, error } = useApi(async () => {
    const [balance, payouts] = await Promise.all([
      unwrap(client.GET('/api/v1/earnings/balance', { params: { query: {} } })),
      unwrap(client.GET('/api/v1/payouts', { params: { query: {} } })).catch(() => []),
    ]);
    return { balance: balance as unknown as Balance, payouts: payouts as unknown as Payout[] };
  }, [client]);
  if (error) return <Alert kind="error">{error}</Alert>;
  if (!data) return <p className="fr-muted">Chargement…</p>;
  const b = data.balance;
  return (
    <>
      <h1>Revenus</h1>
      <div className="fr-stats">
        <Stat label="Solde au grand livre" value={formatMoney(b.balance, b.currency)} />
        <Stat label="Retenu (locations en cours)" value={formatMoney(b.heldForOngoingRentals, b.currency)} />
        <Stat label="Versements en attente" value={formatMoney(b.pendingPayouts, b.currency)} />
        <Stat label="Disponible" value={formatMoney(b.available, b.currency)} />
        {b.commissionDue > 0 && (
          <Stat label="Commission due (paiements directs)" value={formatMoney(b.commissionDue, b.currency)} />
        )}
      </div>
      <h2>Versements</h2>
      {data.payouts.length === 0 ? (
        <p className="fr-muted">Aucun versement.</p>
      ) : (
        <ul>
          {data.payouts.map((p) => (
            <li key={p.id}>
              {formatDate(p.createdAt)} · {formatMoney(p.amount, b.currency)} ·{' '}
              {STATUS_LABEL[p.status] ?? p.status}
            </li>
          ))}
        </ul>
      )}
    </>
  );
}
