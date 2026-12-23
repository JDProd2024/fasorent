'use client';

import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { useEffect, type ReactNode } from 'react';
import { useSession } from '@/lib/session';

const TABS: [string, string][] = [
  ['/compte', 'Tableau de bord'],
  ['/compte/reservations', 'Réservations'],
  ['/compte/annonces', 'Mes annonces'],
  ['/compte/favoris', 'Favoris'],
  ['/compte/messages', 'Messages'],
  ['/compte/revenus', 'Revenus'],
  ['/compte/verification', 'Vérification'],
];

export default function AccountLayout({ children }: { children: ReactNode }) {
  const { me, ready } = useSession();
  const router = useRouter();
  const path = usePathname();
  useEffect(() => {
    if (ready && !me) router.replace(`/connexion?suite=${encodeURIComponent(path)}`);
  }, [ready, me, router, path]);
  if (!ready || !me) return <p className="fr-muted">Chargement…</p>;
  return (
    <>
      <nav className="fr-tabs" aria-label="Mon espace">
        {TABS.map(([href, label]) => (
          <Link
            key={href}
            href={href}
            aria-current={(href === '/compte' ? path === href : path.startsWith(href)) ? 'page' : undefined}
          >
            {label}
          </Link>
        ))}
        {me.organizations.map((o) => (
          <Link
            key={o.id}
            href={`/compte/pro/${o.id}`}
            aria-current={path.startsWith(`/compte/pro/${o.id}`) ? 'page' : undefined}
          >
            {o.name}
          </Link>
        ))}
      </nav>
      {children}
    </>
  );
}
