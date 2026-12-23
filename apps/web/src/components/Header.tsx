'use client';

import Link from 'next/link';
import { useSession } from '@/lib/session';

export function Header() {
  const { me, ready, logout } = useSession();
  return (
    <header className="fr-header">
      <div className="fr-container">
        <Link href="/" className="fr-logo" aria-label="FasoRent, accueil">
          Faso<span>Rent</span>
        </Link>
        <nav className="fr-nav" aria-label="Navigation principale">
          <Link href="/recherche">Rechercher</Link>
          {ready && me ? (
            <>
              <Link href="/compte">Mon espace</Link>
              <Link href="/compte/annonces/nouvelle">Publier</Link>
              <button type="button" className="fr-btn fr-btn--secondary" onClick={() => void logout()}>
                Déconnexion
              </button>
            </>
          ) : (
            <>
              <Link href="/connexion">Connexion</Link>
              <Link href="/inscription" className="fr-btn">
                Créer un compte
              </Link>
            </>
          )}
        </nav>
      </div>
    </header>
  );
}
