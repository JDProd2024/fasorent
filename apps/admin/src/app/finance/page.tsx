'use client';

import { formatDate, formatMoney, unwrap } from '@fasorent/api-client';
import { Alert } from '@fasorent/ui';
import { JustifiedAction } from '@/components/Justify';
import { useAct } from '@/lib/act';
import { useSession } from '@/lib/session';
import { useApi } from '@/lib/use-api';

interface Payout {
  id: string;
  amount: number;
  currency: string;
  requestedAt: string;
  requestedById: string;
  payoutAccount: { maskedNumber: string; providerKey: string; holderName: string };
}

/** Versements (§6.6) : approuvés par un agent financier sous MFA, jamais par le demandeur. */
export default function Finance() {
  const { client } = useSession();
  const { data, error, reload } = useApi(
    async () => (await unwrap(client.GET('/api/v1/admin/finance/payouts'))) as unknown as Payout[],
    [client],
  );
  const { msg, act } = useAct(reload);
  return (
    <>
      <h1>Versements à approuver</h1>
      {(error || msg) && <Alert kind={msg?.kind ?? 'error'}>{msg?.text ?? error}</Alert>}
      {data?.length === 0 && <p className="fr-muted">Aucun versement en attente.</p>}
      {data?.map((p) => (
        <article key={p.id} className="fr-panel" style={{ marginBottom: 12 }}>
          <p>
            <strong>{formatMoney(p.amount, p.currency)}</strong> vers {p.payoutAccount.holderName} (
            {p.payoutAccount.providerKey} {p.payoutAccount.maskedNumber}) · demandé le{' '}
            {formatDate(p.requestedAt, { time: true })}
          </p>
          <div style={{ display: 'flex', gap: 8 }}>
            <JustifiedAction
              label="Approuver"
              onConfirm={(justification) =>
                act('Versement approuvé.', () =>
                  unwrap(
                    client.POST('/api/v1/admin/finance/payouts/{id}/approve', {
                      params: { path: { id: p.id } },
                      body: { justification },
                    }),
                  ),
                )
              }
            />
            <JustifiedAction
              label="Rejeter"
              variant="danger"
              onConfirm={(justification) =>
                act('Versement rejeté.', () =>
                  unwrap(
                    client.POST('/api/v1/admin/finance/payouts/{id}/reject', {
                      params: { path: { id: p.id } },
                      body: { justification },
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
