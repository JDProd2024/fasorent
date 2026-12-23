'use client';

import { useState } from 'react';
import { formatDate, unwrap } from '@fasorent/api-client';
import { Alert } from '@fasorent/ui';
import { useSession } from '@/lib/session';
import { useApi } from '@/lib/use-api';

interface AdminAction {
  id: string;
  actorUserId: string;
  action: string;
  resourceType: string;
  resourceId: string;
  justification: string;
  createdAt: string;
}

/** Journal d'administration (§9.4) : en lecture seule, immuable en base. */
export default function Journal() {
  const { client } = useSession();
  const [resourceType, setResourceType] = useState('');
  const { data, error } = useApi(
    async () =>
      (await unwrap(
        client.GET('/api/v1/admin/actions', { params: { query: resourceType ? { resourceType } : {} } }),
      )) as unknown as AdminAction[],
    [client, resourceType],
  );
  return (
    <>
      <h1>Journal d’administration</h1>
      <div className="fr-filters">
        <select
          className="fr-input"
          aria-label="Type de ressource"
          value={resourceType}
          onChange={(e) => setResourceType(e.target.value)}
        >
          <option value="">Toutes les ressources</option>
          {[
            'user',
            'listing',
            'country',
            'currency',
            'payout',
            'verification',
            'category',
            'commission_rule',
            'sponsored_listing',
          ].map((t) => (
            <option key={t}>{t}</option>
          ))}
        </select>
      </div>
      {error && <Alert kind="error">{error}</Alert>}
      <div className="fr-table-wrap">
        <table className="fr-table">
          <thead>
            <tr>
              <th>Date</th>
              <th>Action</th>
              <th>Ressource</th>
              <th>Justification</th>
            </tr>
          </thead>
          <tbody>
            {data?.map((a) => (
              <tr key={a.id}>
                <td>{formatDate(a.createdAt, { time: true })}</td>
                <td>{a.action}</td>
                <td>
                  {a.resourceType} {a.resourceId.slice(0, 8)}
                </td>
                <td>{a.justification}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
}
