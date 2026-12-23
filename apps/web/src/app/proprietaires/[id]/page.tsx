import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { formatDate } from '@fasorent/api-client';
import { apiGet } from '@/lib/server-api';
import type { Profile } from '@/lib/types';

type Props = { params: Promise<{ id: string }> };

export const metadata: Metadata = { title: 'Profil du propriétaire' };

export default async function OwnerProfile({ params }: Props) {
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/.test(id)) notFound();
  const p = await apiGet<Profile>(`/users/${id}/profile`);
  if (!p) notFound();
  return (
    <section className="fr-panel">
      <h1>{p.displayName}</h1>
      <p>
        {p.identityVerified ? (
          <span className="fr-badge fr-badge--ok">Identité vérifiée</span>
        ) : (
          <span className="fr-badge">Identité non vérifiée</span>
        )}
      </p>
      <p className="fr-muted">
        {p.city ?? 'Burkina Faso'} · membre depuis le {formatDate(p.memberSince)}
      </p>
      {p.bio && <p>{p.bio}</p>}
      <p>
        Note : {p.rating.average ? `${p.rating.average}/5 (${p.rating.count} avis)` : 'pas encore d’avis'} ·{' '}
        {p.publishedListings} annonce(s) en ligne
      </p>
    </section>
  );
}
