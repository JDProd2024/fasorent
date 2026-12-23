'use client';

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { createFasoRentClient, FasoRentError, unwrap, type FasoRentClient } from '@fasorent/api-client';
import type { Me } from './types';

interface SessionState {
  ready: boolean;
  me: Me | null;
  client: FasoRentClient;
  login(phone: string, password: string): Promise<{ mfaToken?: string }>;
  verifyMfa(mfaToken: string, code: string): Promise<void>;
  logout(): Promise<void>;
  reload(): Promise<void>;
  /** Après activation du MFA : nouveau jeton, élevé, puis rechargement des droits. */
  elevate(): Promise<void>;
}

const Ctx = createContext<SessionState | null>(null);

async function sessionCall(path: string, body?: unknown, auth?: string) {
  const res = await fetch(`/api/session/${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...(auth ? { Authorization: `Bearer ${auth}` } : {}) },
    body: body ? JSON.stringify(body) : undefined,
    credentials: 'same-origin',
  });
  const data = res.status === 204 ? null : await res.json().catch(() => null);
  if (!res.ok) {
    const e = data?.error;
    throw new FasoRentError(res.status, e?.code ?? `HTTP_${res.status}`, e?.message ?? 'Erreur', e?.details);
  }
  return data;
}

/** Session du navigateur : jeton d'accès en mémoire seulement, renouvelé par le cookie httpOnly. */
export function SessionProvider({ children }: { children: ReactNode }) {
  const token = useRef<string | null>(null);
  const refreshing = useRef<Promise<string | null> | null>(null);
  const [me, setMe] = useState<Me | null>(null);
  const [ready, setReady] = useState(false);

  const refresh = useCallback(async () => {
    refreshing.current ??= sessionCall('refresh')
      .then((d: { accessToken: string } | null) => (token.current = d?.accessToken ?? null))
      .catch(() => (token.current = null))
      .finally(() => (refreshing.current = null));
    return refreshing.current;
  }, []);

  const client = useMemo(
    () =>
      createFasoRentClient({
        baseUrl: typeof window === 'undefined' ? 'http://localhost' : window.location.origin,
        locale: 'fr',
        getSession: () => (token.current ? { accessToken: token.current } : null),
        refresh: async () => {
          const t = await refresh();
          return t ? { accessToken: t } : null;
        },
      }),
    [refresh],
  );

  const loadMe = useCallback(async () => {
    if (!token.current) return setMe(null);
    try {
      setMe((await unwrap(client.GET('/api/v1/users/me'))) as unknown as Me);
    } catch {
      setMe(null);
    }
  }, [client]);

  useEffect(() => {
    refresh()
      .then(loadMe)
      .finally(() => setReady(true));
  }, [refresh, loadMe]);

  const value = useMemo<SessionState>(
    () => ({
      ready,
      me,
      client,
      async login(phone, password) {
        const d = await sessionCall('login', { phone, password });
        if (d.mfaRequired) return { mfaToken: d.mfaToken as string };
        token.current = d.accessToken;
        await loadMe();
        return {};
      },
      async verifyMfa(mfaToken, code) {
        const d = await sessionCall('mfa', { mfaToken, code });
        token.current = d.accessToken;
        await loadMe();
      },
      async logout() {
        await sessionCall('logout', undefined, token.current ?? undefined).catch(() => undefined);
        token.current = null;
        setMe(null);
      },
      reload: loadMe,
      async elevate() {
        await refresh();
        await loadMe();
      },
    }),
    [ready, me, client, loadMe, refresh],
  );
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useSession(): SessionState {
  const s = useContext(Ctx);
  if (!s) throw new Error('SessionProvider manquant');
  return s;
}

/** Message lisible pour une erreur de l'API. */
export function errorMessage(e: unknown): string {
  if (e instanceof FasoRentError) {
    if (e.status === 0 || e.code === 'HTTP_0') return 'Connexion impossible. Vérifiez votre réseau.';
    return e.message;
  }
  if (e instanceof TypeError) return 'Connexion impossible. Vérifiez votre réseau.';
  return 'Une erreur est survenue.';
}
