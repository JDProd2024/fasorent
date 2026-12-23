import Link from 'next/link';
import { formatMoney, PRICE_UNIT_LABEL } from '@fasorent/api-client';
import type { ListingSummary } from '@/lib/types';

export function ListingCard({ l, priority = false }: { l: ListingSummary; priority?: boolean }) {
  return (
    <article className="fr-card" data-testid="listing-card">
      <Link href={`/annonces/${l.id}`}>
        <div className="fr-card__media">
          {l.cover ? (
            <img
              src={l.cover.variants?.w400 ?? l.cover.url}
              srcSet={
                l.cover.variants?.w400 && l.cover.variants.w1200
                  ? `${l.cover.variants.w400} 400w, ${l.cover.variants.w1200} 1200w`
                  : undefined
              }
              sizes="(max-width: 600px) 100vw, 400px"
              alt=""
              loading={priority ? 'eager' : 'lazy'}
              decoding="async"
              width={400}
              height={300}
            />
          ) : (
            <span aria-hidden="true">📦</span>
          )}
        </div>
        <div className="fr-card__body">
          {l.sponsored && (
            <span className="fr-badge fr-badge--sponsored" data-testid="sponsored">
              Sponsorisé
            </span>
          )}
          <h3>{l.title}</h3>
          <p className="fr-muted" style={{ margin: '0 0 6px' }}>
            {l.location.city}
            {l.distanceKm != null && ` · ${l.distanceKm} km`}
            {l.category && ` · ${l.category.name}`}
          </p>
          <span className="fr-price">
            {formatMoney(l.price.amount, l.price.currency)} / {PRICE_UNIT_LABEL[l.price.unit] ?? l.price.unit}
          </span>
        </div>
      </Link>
    </article>
  );
}
