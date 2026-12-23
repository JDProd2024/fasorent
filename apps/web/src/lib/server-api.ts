import 'server-only';
import { API } from './config';

/**
 * Lecture publique côté serveur (pages rendues pour le référencement et un LCP rapide).
 * API injoignable (construction sans base, panne) : null, la page s'affiche dégradée au lieu
 * d'échouer, et sera régénérée à la prochaine revalidation.
 */
export async function apiGet<T>(
  path: string,
  opts: { revalidate?: number; locale?: string } = {},
): Promise<T | null> {
  let res: Response;
  try {
    res = await fetch(`${API}${path}`, {
      headers: { 'Accept-Language': opts.locale ?? 'fr' },
      next: { revalidate: opts.revalidate ?? 60 },
    });
  } catch {
    return null;
  }
  if (res.status === 404) return null;
  if (!res.ok) throw new Error(`API ${res.status} sur ${path}`);
  return (await res.json()) as T;
}
