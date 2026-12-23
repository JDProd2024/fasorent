import AsyncStorage from '@react-native-async-storage/async-storage';
import NetInfo from '@react-native-community/netinfo';
import * as SecureStore from 'expo-secure-store';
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
import {
  createFasoRentClient,
  FasoRentError,
  idempotencyKey,
  OfflineQueue,
  type FasoRentClient,
  type QueuedAction,
  type Session,
} from '@fasorent/api-client';
import { API_URL } from './config';
import { registerPush } from './push';

const RT_KEY = 'fasorent.refresh';

/**
 * Session mobile (ADR 0002) : jeton d'accès en mémoire, jeton de renouvellement dans le trousseau
 * (Keychain iOS, Keystore Android) via expo-secure-store, jamais dans AsyncStorage.
 */
interface Ctx {
  client: FasoRentClient;
  signedIn: boolean;
  ready: boolean;
  online: boolean;
  pending: number;
  login(phone: string, password: string): Promise<{ mfaToken?: string }>;
  verifyMfa(mfaToken: string, code: string): Promise<void>;
  logout(): Promise<void>;
  /** Action rangée si le réseau manque, rejouée dans l'ordre au retour (A-26). */
  sendOrQueue(a: Pick<QueuedAction, 'method' | 'path' | 'body'>): Promise<'sent' | 'queued'>;
}

const SessionContext = createContext<Ctx | null>(null);

async function post<T>(path: string, body: unknown): Promise<T> {
  const res = await fetch(`${API_URL}/api/v1${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  const data = (await res.json().catch(() => ({}))) as T & { error?: { code: string; message: string } };
  if (!res.ok)
    throw new FasoRentError(res.status, data.error?.code ?? 'INTERNAL', data.error?.message ?? 'Erreur');
  return data;
}

export function SessionProvider({ children }: { children: ReactNode }) {
  const access = useRef<string | null>(null);
  const [signedIn, setSignedIn] = useState(false);
  const [ready, setReady] = useState(false);
  const [online, setOnline] = useState(true);
  const [pending, setPending] = useState(0);

  const store = useCallback(async (s: { accessToken: string; refreshToken: string }) => {
    access.current = s.accessToken;
    await SecureStore.setItemAsync(RT_KEY, s.refreshToken);
    setSignedIn(true);
  }, []);

  const refresh = useCallback(async (): Promise<Session | null> => {
    const rt = await SecureStore.getItemAsync(RT_KEY);
    if (!rt) return null;
    try {
      const s = await post<{ accessToken: string; refreshToken: string }>('/auth/refresh', {
        refreshToken: rt,
      });
      await store(s);
      return s;
    } catch (e) {
      // Jeton refusé : session finie. Erreur réseau : on garde le jeton pour plus tard.
      if (e instanceof FasoRentError && e.status === 401) {
        await SecureStore.deleteItemAsync(RT_KEY);
        access.current = null;
        setSignedIn(false);
      }
      return null;
    }
  }, [store]);

  const client = useMemo(
    () =>
      createFasoRentClient({
        baseUrl: API_URL,
        locale: 'fr',
        getSession: () => (access.current ? { accessToken: access.current } : null),
        refresh,
      }),
    [refresh],
  );

  const queue = useMemo(
    () =>
      new OfflineQueue(
        AsyncStorage,
        async (a) => {
          const res = await fetch(`${API_URL}${a.path}`, {
            method: a.method,
            headers: {
              'Content-Type': 'application/json',
              'Idempotency-Key': a.idempotencyKey,
              ...(access.current ? { Authorization: `Bearer ${access.current}` } : {}),
            },
            body: a.body === undefined ? undefined : JSON.stringify(a.body),
          });
          if (res.status === 401 && (await refresh())) return { status: 503 }; // rejoué au prochain passage, jeton neuf
          return { status: res.status, body: await res.json().catch(() => undefined) };
        },
        { newKey: idempotencyKey },
      ),
    [refresh],
  );

  useEffect(() => {
    if (signedIn) void registerPush(client).catch(() => undefined);
  }, [signedIn, client]);

  const flush = useCallback(async () => {
    await queue.flush().catch(() => undefined);
    setPending((await queue.list()).length);
  }, [queue]);

  useEffect(() => {
    void refresh().finally(() => setReady(true));
    void queue.list().then((l) => setPending(l.length));
    return NetInfo.addEventListener((s) => {
      const on = s.isConnected !== false && s.isInternetReachable !== false;
      setOnline(on);
      if (on) void flush();
    });
  }, [refresh, queue, flush]);

  const value = useMemo<Ctx>(
    () => ({
      client,
      signedIn,
      ready,
      online,
      pending,
      async login(phone, password) {
        const r = await post<
          { accessToken: string; refreshToken: string } | { mfaRequired: true; mfaToken: string }
        >('/auth/login', { phone, password });
        if ('mfaToken' in r) return { mfaToken: r.mfaToken };
        await store(r);
        return {};
      },
      async verifyMfa(mfaToken, code) {
        await store(
          await post<{ accessToken: string; refreshToken: string }>('/auth/mfa/verify', { mfaToken, code }),
        );
      },
      async logout() {
        if (access.current)
          await fetch(`${API_URL}/api/v1/auth/logout`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${access.current}` },
            body: '{}',
          }).catch(() => undefined);
        await SecureStore.deleteItemAsync(RT_KEY);
        access.current = null;
        setSignedIn(false);
      },
      async sendOrQueue(a) {
        await queue.enqueue(a);
        if (online) await flush();
        else setPending((await queue.list()).length);
        return (await queue.list()).length === 0 ? 'sent' : 'queued';
      },
    }),
    [client, signedIn, ready, online, pending, store, queue, flush],
  );
  return <SessionContext.Provider value={value}>{children}</SessionContext.Provider>;
}

export function useSession(): Ctx {
  const c = useContext(SessionContext);
  if (!c) throw new Error('SessionProvider manquant');
  return c;
}

export function errorMessage(e: unknown): string {
  if (e instanceof FasoRentError) return e.message;
  return 'Réseau indisponible. Réessayez quand la connexion revient.';
}
