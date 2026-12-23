import { NextResponse } from 'next/server';
import {
  clearSession,
  forward,
  refreshCookie,
  sameOrigin,
  withSession,
  type TokenPair,
} from '@/lib/session-cookie';

/** Renouvelle la session à partir du cookie (rotation : l'ancien jeton devient inutilisable). */
export async function POST(req: Request) {
  if (!sameOrigin(req))
    return NextResponse.json({ error: { code: 'FORBIDDEN', message: 'Origine refusée' } }, { status: 403 });
  const token = await refreshCookie();
  // Pas de session : réponse vide (204), pas une erreur affichée dans la console du visiteur.
  if (!token) return clearSession(204);
  const res = await forward('/auth/refresh', { refreshToken: token }, req);
  if (!res.ok) return clearSession(401);
  return withSession((await res.json()) as TokenPair);
}
