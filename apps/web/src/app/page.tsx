import Link from 'next/link';
import { ListingCard } from '@/components/ListingCard';
import { apiGet } from '@/lib/server-api';
import type { Category, SearchResult } from '@/lib/types';

// Rendu à chaque requête ; les données de l'API restent en cache 60 s (fetch), sans figer
// une page vide si l'API était injoignable lors de la construction.
export const dynamic = 'force-dynamic';

export default async function Home() {
  const [categories, latest] = await Promise.all([
    apiGet<Category[]>('/categories', { revalidate: 300 }),
    apiGet<SearchResult>('/search?sort=newest&pageSize=8'),
  ]);
  return (
    <>
      <section className="fr-hero">
        <h1>Louez ce dont vous avez besoin, près de chez vous</h1>
        <p>
          Matériel, véhicules, salles, équipements d’événement : des propriétaires vérifiés partout au Burkina
          Faso.
        </p>
        <form className="fr-search" action="/recherche" role="search">
          <label htmlFor="q" className="fr-sr-only">
            Que voulez-vous louer ?
          </label>
          <input id="q" name="q" placeholder="Chapiteau, groupe électrogène, voiture…" />
          <button className="fr-btn fr-btn--gold" type="submit">
            Rechercher
          </button>
        </form>
      </section>

      <h2>Catégories</h2>
      <nav className="fr-filters" aria-label="Catégories">
        {(categories ?? []).map((c) => (
          <Link key={c.id} href={`/recherche?category=${c.slug}`} className="fr-btn fr-btn--secondary">
            {c.name}
          </Link>
        ))}
      </nav>

      <h2>Dernières annonces</h2>
      <div className="fr-grid">
        {(latest?.items ?? []).map((l, i) => (
          <ListingCard key={l.id} l={l} priority={i < 2} />
        ))}
      </div>
    </>
  );
}
