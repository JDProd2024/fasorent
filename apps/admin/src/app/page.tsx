'use client';

import { formatMoney, unwrap } from '@fasorent/api-client';
import { Alert, Badge, Stat } from '@fasorent/ui';
import { useCan } from '@/components/Shell';
import { useSession } from '@/lib/session';
import { useApi } from '@/lib/use-api';

interface Stats {
  revenue: {
    commission: number;
    serviceFee: number;
    subscriptions: number;
    sponsoring: number;
    total: number;
  };
  flows: { cashIn: number; refunds: number; depositsHeld: number };
  bookings: Record<string, number>;
  activity: { newUsers: number; publishedListings: number; openDisputes: number; openReports: number };
  checks: {
    ledgerBalanced: boolean;
    commissionsReconciled: boolean;
    commissionsRecorded: number;
    commissionsInLedger: number;
  };
}

/** Indicateurs (§9.2) : chiffres financiers lus au grand livre, contrôles de cohérence visibles. */
export default function Dashboard() {
  const { client, me } = useSession();
  const can = useCan('analytics.read');
  const { data: s, error } = useApi(
    async () =>
      can
        ? ((await unwrap(client.GET('/api/v1/admin/stats', { params: { query: {} } }))) as unknown as Stats)
        : null,
    [client, can],
  );
  if (!can)
    return (
      <>
        <h1>Bonjour {me?.profile?.displayName}</h1>
        <p>Choisissez une file de travail dans le menu.</p>
      </>
    );
  if (error) return <Alert kind="error">{error}</Alert>;
  if (!s) return <p className="fr-muted">Chargement…</p>;
  return (
    <>
      <h1>Tableau de bord · 30 derniers jours</h1>
      <p>
        <Badge tone={s.checks.ledgerBalanced ? 'ok' : 'danger'}>
          {s.checks.ledgerBalanced ? 'Grand livre équilibré' : 'Grand livre déséquilibré'}
        </Badge>{' '}
        <Badge tone={s.checks.commissionsReconciled ? 'ok' : 'danger'}>
          {s.checks.commissionsReconciled
            ? 'Commissions rapprochées'
            : `Écart de commissions : ${s.checks.commissionsRecorded} ≠ ${s.checks.commissionsInLedger}`}
        </Badge>
      </p>
      <h2>Revenus de la plateforme</h2>
      <div className="fr-stats" data-testid="revenue">
        <Stat label="Total" value={formatMoney(s.revenue.total)} />
        <Stat label="Commissions" value={formatMoney(s.revenue.commission)} />
        <Stat label="Frais de service" value={formatMoney(s.revenue.serviceFee)} />
        <Stat label="Abonnements" value={formatMoney(s.revenue.subscriptions)} />
        <Stat label="Sponsoring" value={formatMoney(s.revenue.sponsoring)} />
      </div>
      <h2>Flux</h2>
      <div className="fr-stats">
        <Stat label="Encaissé" value={formatMoney(s.flows.cashIn)} />
        <Stat label="Remboursé" value={formatMoney(s.flows.refunds)} />
        <Stat label="Cautions encaissées" value={formatMoney(s.flows.depositsHeld)} />
      </div>
      <h2>Activité</h2>
      <div className="fr-stats">
        <Stat label="Nouveaux comptes" value={s.activity.newUsers} />
        <Stat label="Annonces publiées" value={s.activity.publishedListings} />
        <Stat label="Litiges ouverts" value={s.activity.openDisputes} />
        <Stat label="Signalements ouverts" value={s.activity.openReports} />
        {Object.entries(s.bookings).map(([k, v]) => (
          <Stat key={k} label={`Réservations ${k}`} value={v} />
        ))}
      </div>
    </>
  );
}
