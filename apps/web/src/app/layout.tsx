import type { Metadata, Viewport } from 'next';
import Link from 'next/link';
import type { ReactNode } from 'react';
import '@fasorent/ui/styles.css';
import { Header } from '@/components/Header';
import { OfflineBanner } from '@/components/OfflineBanner';
import { Providers } from '@/components/Providers';

export const metadata: Metadata = {
  title: { default: 'FasoRent · Louer près de chez vous au Burkina Faso', template: '%s · FasoRent' },
  description:
    'Location de matériel, véhicules, espaces et équipements entre particuliers et professionnels, au Burkina Faso.',
  applicationName: 'FasoRent',
};

export const viewport: Viewport = { width: 'device-width', initialScale: 1, themeColor: '#0b6b3a' };

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="fr">
      <body>
        <a href="#contenu" className="fr-sr-only">
          Aller au contenu
        </a>
        <Providers>
          <OfflineBanner />
          <Header />
          <main id="contenu" className="fr-main">
            <div className="fr-container">{children}</div>
          </main>
        </Providers>
        <footer className="fr-footer">
          <div className="fr-container">
            <nav aria-label="Informations">
              <Link href="/faq">Questions fréquentes</Link>
              <Link href="/conditions">Conditions d’utilisation</Link>
              <Link href="/confidentialite">Confidentialité</Link>
            </nav>
            <p>FasoRent · Montants en francs CFA (XOF) · Heure de Ouagadougou</p>
          </div>
        </footer>
      </body>
    </html>
  );
}
