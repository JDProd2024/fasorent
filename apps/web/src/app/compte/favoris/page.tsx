'use client';

import { unwrap } from '@fasorent/api-client';
import { Alert } from '@fasorent/ui';
import { ListingCard } from '@/components/ListingCard';
import { useSession } from '@/lib/session';
import { useApi } from '@/lib/use-api';
import type { ListingSummary } from '@/lib/types';

export default function Favorites() {
  const { client } = useSession();
  const { data, error } = useApi(async () => {
    const r = await unwrap(client.GET('/api/v1/listings/favorites'));
    return ((r as unknown as { items?: ListingSummary[] }).items ?? r) as unknown as ListingSummary[];
  }, [client]);
  return (
    <>
      <h1>Favoris</h1>
      {error && <Alert kind="error">{error}</Alert>}
      {data?.length === 0 && <p className="fr-muted">Aucun favori.</p>}
      <div className="fr-grid">
        {data?.map((l) => (
          <ListingCard key={l.id} l={l} />
        ))}
      </div>
    </>
  );
}
