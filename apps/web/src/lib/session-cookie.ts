import 'server-only';
import { cookies } from 'next/headers';
import { NextResponse } from 'next/server';
import { API, REFRESH_COOKIE } from './config';

interface TokenPair {
  accessToken: string;
  accessTokenExpiresIn: number;
  refreshToken: string;
  refreshTokenExpiresAt: string;
  mfa: boolean;
}

/**
 * ADR 0002 : le jeton de rafraîchissement reste dans un cookie httpOnly, limité aux routes de
 * session ; le navigateur ne garde que le jeton d'accès, en mémoire.
 */
export function withSession(pair: TokenPair, status = 200): NextResponse {
  const res = NextResponse.json(
    { accessToken: pair.accessToken, expiresIn: pair.accessTokenExpiresIn, mfa: pair.mfa },
    { status },
  );
  res.cookies.set(REFRESH_COOKIE, pair.refreshToken, {
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production',
    sameSite: 'strict',
    path: '/api/session',
    expires: new Date(pair.refreshTokenExpiresAt),
  });
  return res;
}

export function clearSession(status = 204): NextResponse {
  const res = new NextResponse(null, { status });
  res.cookies.set(REFRESH_COOKIE, '', { httpOnly: true, path: '/api/session', maxAge: 0 });
  return res;
}

export async function refreshCookie(): Promise<string | undefined> {
  return (await cookies()).get(REFRESH_COOKIE)?.value;
}

/** Relaie une requête vers l'API en conservant l'adresse du client (limites de débit, journal). */
export async function forward(
  path: string,
  body: unknown,
  req: Request,
  auth?: string | null,
): Promise<Response> {
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  const ip = req.headers.get('x-forwarded-for');
  if (ip) headers['X-Forwarded-For'] = ip;
  const ua = req.headers.get('user-agent');
  if (ua) headers['User-Agent'] = ua;
  if (auth) headers.Authorization = auth;
  return fetch(`${API}${path}`, { method: 'POST', headers, body: JSON.stringify(body), cache: 'no-store' });
}

/** Les routes de session n'acceptent que des requêtes du site lui-même (défense CSRF en plus de SameSite). */
export function sameOrigin(req: Request): boolean {
  const origin = req.headers.get('origin');
  if (!origin) return true;
  return new URL(origin).host === req.headers.get('host');
}

export type { TokenPair };
