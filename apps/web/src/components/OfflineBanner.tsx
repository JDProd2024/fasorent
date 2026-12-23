'use client';

import { useEffect, useState } from 'react';

/** Connexion instable (§10.1) : on prévient au lieu de laisser une action échouer en silence. */
export function OfflineBanner() {
  const [offline, setOffline] = useState(false);
  useEffect(() => {
    const update = () => setOffline(!navigator.onLine);
    update();
    window.addEventListener('online', update);
    window.addEventListener('offline', update);
    return () => {
      window.removeEventListener('online', update);
      window.removeEventListener('offline', update);
    };
  }, []);
  if (!offline) return null;
  return (
    <div className="fr-offline" role="status">
      Hors ligne : les pages déjà vues restent consultables, vos actions seront à refaire au retour du réseau.
    </div>
  );
}
