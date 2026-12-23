import type { Metadata } from 'next';
import type { ReactNode } from 'react';
import '@fasorent/ui/styles.css';
import { Shell } from '@/components/Shell';
import { SessionProvider } from '@/lib/session';

export const metadata: Metadata = {
  title: 'FasoRent · Back-office',
  robots: { index: false, follow: false },
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="fr">
      <body>
        <SessionProvider>
          <Shell>{children}</Shell>
        </SessionProvider>
      </body>
    </html>
  );
}
