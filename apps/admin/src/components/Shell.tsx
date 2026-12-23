'use client';

import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { useEffect, type ReactNode } from 'react';
import { useSession } from '@/lib/session';

/** Menu filtré par permission : chaque rôle ne voit que ses écrans (le serveur refuse le reste). */
const NAV: { href: string; label: string; perm?: string }[] = [
  { href: '/', label: 'Tableau de bord', perm: 'analytics.read' },
  { href: '/moderation', label: 'Modération', perm: 'listings.moderate' },
  { href: '/signalements', label: 'Signalements', perm: 'reports.handle' },
  { href: '/verifications', label: 'Vérifications', perm: 'verifications.review' },
  { href: '/litiges', label: 'Litiges', perm: 'disputes.decide' },
  { href: '/finance', label: 'Versements', perm: 'payouts.approve' },
  { href: '/commissions', label: 'Commissions', perm: 'commissions.manage' },
  { href: '/comptes', label: 'Comptes', perm: 'users.read' },
  { href: '/catalogue', label: 'Catalogue', perm: 'categories.manage' },
  { href: '/pays', label: 'Pays et devises', perm: 'settings.manage' },
  { href: '/journal', label: 'Journal', perm: 'audit.read' },
];

const PUBLIC = ['/connexion', '/mfa'];

export function Shell({ children }: { children: ReactNode }) {
  const { me, ready, logout } = useSession();
  const path = usePathname();
  const router = useRouter();
  const isPublic = PUBLIC.includes(path);
  useEffect(() => {
    if (!ready || isPublic) return;
    if (!me) router.replace('/connexion');
    else if (me.mfa.required && !me.mfa.session) router.replace('/mfa');
  }, [ready, me, isPublic, router]);

  const items = NAV.filter((n) => !n.perm || me?.permissions.includes(n.perm));
  return (
    <>
      <header className="fr-header">
        <div className="fr-container">
          <Link href="/" className="fr-logo">
            Faso<span>Rent</span> · back-office
          </Link>
          {me && (
            <nav className="fr-nav" aria-label="Back-office">
              {items.map((n) => (
                <Link key={n.href} href={n.href} aria-current={path === n.href ? 'page' : undefined}>
                  {n.label}
                </Link>
              ))}
              <button
                className="fr-btn fr-btn--secondary"
                type="button"
                onClick={() => void logout().then(() => router.replace('/connexion'))}
              >
                Déconnexion
              </button>
            </nav>
          )}
        </div>
      </header>
      <main className="fr-main">
        <div className="fr-container">
          {isPublic ? (
            children
          ) : !ready || !me ? (
            <p className="fr-muted">Chargement…</p>
          ) : items.length === 0 ? (
            <div className="fr-alert fr-alert--error" role="alert">
              Ce compte n’a aucun rôle d’administration. Le back-office est réservé à l’équipe FasoRent.
            </div>
          ) : (
            children
          )}
        </div>
      </main>
    </>
  );
}

export function useCan(perm: string): boolean {
  const { me } = useSession();
  return Boolean(me?.permissions.includes(perm));
}
