'use client';

import { formatDate, unwrap } from '@fasorent/api-client';
import { Alert, Button, STATUS_LABEL } from '@fasorent/ui';
import { useAct } from '@/lib/act';
import { useSession } from '@/lib/session';
import { useApi } from '@/lib/use-api';

interface Dispute {
  id: string;
  bookingId: string;
  type: string;
  status: string;
  createdAt: string;
  assignedToId?: string | null;
}

export default function Disputes() {
  const { client, me } = useSession();
  const { data, error, reload } = useApi(
    async () =>
      (await unwrap(client.GET('/api/v1/admin/disputes', { params: { query: {} } }))) as unknown as Dispute[],
    [client],
  );
  const { msg, act } = useAct(reload);
  return (
    <>
      <h1>Litiges</h1>
      {(error || msg) && <Alert kind={msg?.kind ?? 'error'}>{msg?.text ?? error}</Alert>}
      {data?.length === 0 && <p className="fr-muted">Aucun litige ouvert.</p>}
      {data && data.length > 0 && (
        <div className="fr-table-wrap">
          <table className="fr-table">
            <thead>
              <tr>
                <th>Ouvert le</th>
                <th>Type</th>
                <th>Statut</th>
                <th>Agent</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {data.map((d) => (
                <tr key={d.id}>
                  <td>{formatDate(d.createdAt, { time: true })}</td>
                  <td>{d.type}</td>
                  <td>{STATUS_LABEL[d.status] ?? d.status}</td>
                  <td>{d.assignedToId === me?.id ? 'moi' : d.assignedToId ? 'assigné' : '—'}</td>
                  <td>
                    {!d.assignedToId && (
                      <Button
                        variant="secondary"
                        onClick={() =>
                          void act('Litige pris en charge.', () =>
                            unwrap(
                              client.POST('/api/v1/admin/disputes/{id}/assign', {
                                params: { path: { id: d.id } },
                                body: {} as never,
                              }),
                            ),
                          )
                        }
                      >
                        Prendre en charge
                      </Button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <p className="fr-muted">
        La décision (remboursement, caution) se prend sur la fiche du litige, avec les preuves et les échanges
        : API /admin/disputes/:id/decide.
      </p>
    </>
  );
}
