import type { Metadata } from 'next';
import Link from 'next/link';
import { ListingCard } from '@/components/ListingCard';
import { apiGet } from '@/lib/server-api';
import type { Category, SearchResult } from '@/lib/types';

export const metadata: Metadata = { title: 'Rechercher' };

const KEYS = [
  'q',
  'category',
  'city',
  'sort',
  'priceUnit',
  'startsAt',
  'endsAt',
  'verified',
  'page',
] as const;

export default async function Search({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | undefined>>;
}) {
  const sp = await searchParams;
  const qs = new URLSearchParams();
  for (const k of KEYS) if (sp[k]) qs.set(k, sp[k]!);
  if (sp.startsAt) qs.set('startsAt', new Date(sp.startsAt).toISOString());
  if (sp.endsAt) qs.set('endsAt', new Date(sp.endsAt).toISOString());
  qs.set('pageSize', '20');
  const [result, categories] = await Promise.all([
    apiGet<SearchResult>(`/search?${qs}`, { revalidate: 30 }).catch(() => null),
    apiGet<Category[]>('/categories', { revalidate: 300 }),
  ]);
  const page = Number(sp.page ?? 1);
  const pages = result ? Math.ceil(result.total / result.pageSize) : 0;
  const link = (p: number) => {
    const n = new URLSearchParams(qs);
    n.delete('pageSize');
    n.set('page', String(p));
    return `/recherche?${n}`;
  };
  return (
    <>
      <h1>Rechercher</h1>
      <form className="fr-filters" role="search" aria-label="Filtres">
        <input className="fr-input" name="q" defaultValue={sp.q} placeholder="Mot-clé" aria-label="Mot-clé" />
        <select className="fr-input" name="category" defaultValue={sp.category ?? ''} aria-label="Catégorie">
          <option value="">Toutes catégories</option>
          {(categories ?? []).map((c) => (
            <option key={c.id} value={c.slug}>
              {c.name}
            </option>
          ))}
        </select>
        <input
          className="fr-input"
          name="city"
          defaultValue={sp.city}
          placeholder="Ville"
          aria-label="Ville"
        />
        <input
          className="fr-input"
          type="date"
          name="startsAt"
          defaultValue={sp.startsAt?.slice(0, 10)}
          aria-label="Du"
        />
        <input
          className="fr-input"
          type="date"
          name="endsAt"
          defaultValue={sp.endsAt?.slice(0, 10)}
          aria-label="Au"
        />
        <select className="fr-input" name="sort" defaultValue={sp.sort ?? 'relevance'} aria-label="Tri">
          <option value="relevance">Pertinence</option>
          <option value="newest">Plus récentes</option>
          <option value="price_asc">Prix croissant</option>
          <option value="price_desc">Prix décroissant</option>
        </select>
        <label className="fr-input" style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
          <input type="checkbox" name="verified" value="true" defaultChecked={sp.verified === 'true'} />{' '}
          Propriétaires vérifiés
        </label>
        <button className="fr-btn" type="submit">
          Filtrer
        </button>
      </form>
      {!result ? (
        <p className="fr-alert fr-alert--error">La recherche est momentanément indisponible.</p>
      ) : result.items.length === 0 ? (
        <p className="fr-muted">Aucune annonce ne correspond. Essayez un autre mot-clé ou une autre ville.</p>
      ) : (
        <>
          <h2 className="fr-muted" style={{ fontSize: '1rem', fontWeight: 400 }} aria-live="polite">
            {result.total} annonce{result.total > 1 ? 's' : ''}
          </h2>
          <div className="fr-grid">
            {result.items.map((l, i) => (
              <ListingCard key={l.id} l={l} priority={i < 2} />
            ))}
          </div>
          {pages > 1 && (
            <nav aria-label="Pages" style={{ display: 'flex', gap: 8, marginTop: 16 }}>
              {page > 1 && <Link href={link(page - 1)}>← Précédente</Link>}
              <span>
                Page {page} / {pages}
              </span>
              {page < pages && <Link href={link(page + 1)}>Suivante →</Link>}
            </nav>
          )}
        </>
      )}
    </>
  );
}
