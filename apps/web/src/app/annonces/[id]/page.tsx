import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { formatMoney, PRICE_UNIT_LABEL } from '@fasorent/api-client';
import { BookingWidget } from '@/components/BookingWidget';
import { apiGet } from '@/lib/server-api';
import type { ListingDetail } from '@/lib/types';

interface Reviews {
  average: number | null;
  count: number;
  items: { id: string; rating: number; comment: string | null; author?: string | null }[];
}

type Props = { params: Promise<{ id: string }> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { id } = await params;
  const l = /^[0-9a-f-]{36}$/.test(id) ? await apiGet<ListingDetail>(`/listings/${id}`) : null;
  return l ? { title: l.title, description: l.description.slice(0, 160) } : { title: 'Annonce introuvable' };
}

const MODE: Record<string, string> = {
  INSTANT: 'Réservation immédiate',
  REQUEST: 'Sur demande : le propriétaire accepte sous 24 h',
  VERIFIED: 'Réservée aux locataires vérifiés',
};

export default async function ListingPage({ params }: Props) {
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/.test(id)) notFound();
  const [l, reviews] = await Promise.all([
    apiGet<ListingDetail>(`/listings/${id}`),
    apiGet<Reviews>(`/listings/${id}/reviews`),
  ]);
  if (!l) notFound();
  const photos = l.media.filter((m) => m.kind === 'photo');
  return (
    <div className="fr-layout-2">
      <article>
        <p className="fr-muted">
          <Link href={`/recherche?category=${l.category?.slug ?? ''}`}>{l.category?.name}</Link> ·{' '}
          {l.location.city}
        </p>
        <h1>{l.title}</h1>
        <div className="fr-card__media fr-card" style={{ marginBottom: 16 }}>
          {photos[0] ? (
            <img
              src={photos[0].variants?.w1200 ?? photos[0].url}
              srcSet={
                photos[0].variants?.w400 && photos[0].variants.w1200
                  ? `${photos[0].variants.w400} 400w, ${photos[0].variants.w1200} 1200w`
                  : undefined
              }
              sizes="(max-width: 800px) 100vw, 800px"
              alt={l.title}
              fetchPriority="high"
              width={800}
              height={600}
            />
          ) : (
            <span aria-hidden="true">📦</span>
          )}
        </div>
        <p className="fr-price" style={{ fontSize: '1.3rem' }}>
          {formatMoney(l.price.amount, l.price.currency)} / {PRICE_UNIT_LABEL[l.price.unit] ?? l.price.unit}
        </p>
        {l.deposit.amount > 0 && (
          <p>
            Caution : <strong>{formatMoney(l.deposit.amount, l.deposit.currency)}</strong>, restituée après la
            restitution du bien.
          </p>
        )}
        <p>
          <span className="fr-badge">{MODE[l.bookingMode]}</span>{' '}
          <span className="fr-badge">{l.units} disponible(s)</span>
        </p>
        <h2>Description</h2>
        <p style={{ whiteSpace: 'pre-line' }}>{l.description}</p>
        {l.attributes.length > 0 && (
          <>
            <h2>Caractéristiques</h2>
            <dl>
              {l.attributes.map((a) => (
                <div key={a.key} style={{ display: 'flex', gap: 8 }}>
                  <dt className="fr-muted">{a.label} :</dt>
                  <dd style={{ margin: 0 }}>{a.display}</dd>
                </div>
              ))}
            </dl>
          </>
        )}
        <h2>Remise du bien</h2>
        <ul>
          {l.delivery.pickup && <li>Retrait chez le propriétaire</li>}
          {l.delivery.owner && <li>Livraison par le propriétaire</li>}
          {l.delivery.partner && <li>Livraison par un partenaire</li>}
        </ul>
        {l.conditions && (
          <>
            <h2>Conditions du propriétaire</h2>
            <p style={{ whiteSpace: 'pre-line' }}>{l.conditions}</p>
          </>
        )}
        <h2>Avis {reviews?.count ? `(${reviews.average}/5, ${reviews.count})` : ''}</h2>
        {reviews?.items.length ? (
          reviews.items.map((r) => (
            <blockquote key={r.id} className="fr-panel" style={{ margin: '0 0 8px' }}>
              <strong aria-label={`${r.rating} sur 5`}>{'★'.repeat(r.rating)}</strong> {r.comment}
            </blockquote>
          ))
        ) : (
          <p className="fr-muted">Pas encore d’avis.</p>
        )}
      </article>
      <aside>
        <div className="fr-panel">
          <p>
            Proposé par{' '}
            {l.owner.type === 'user' ? (
              <Link href={`/proprietaires/${l.owner.id}`}>{l.owner.name}</Link>
            ) : (
              <strong>{l.owner.name}</strong>
            )}
          </p>
          <BookingWidget
            listingId={l.id}
            ownerId={l.owner.id}
            bookingMode={l.bookingMode}
            unit={l.price.unit}
          />
        </div>
      </aside>
    </div>
  );
}
