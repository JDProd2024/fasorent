import createClient, { type Middleware } from 'openapi-fetch';
import type { paths } from './schema';

/** Corps d'erreur commun de l'API (§11). */
export interface ApiErrorBody {
  error: { code: string; message: string; details?: unknown; requestId?: string };
}

export class FasoRentError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    readonly details?: unknown,
    readonly requestId?: string,
  ) {
    super(message);
    this.name = 'FasoRentError';
  }
}

export interface Session {
  accessToken: string;
  refreshToken?: string;
}

export interface ClientOptions {
  baseUrl: string;
  /** Jeton d'accès courant (mémoire, stockage sécurisé…). */
  getSession?: () => Session | null | Promise<Session | null>;
  /**
   * Renouvellement après un 401 : renvoie la nouvelle session ou null. Le web le confie à son
   * serveur (cookie httpOnly, ADR 0002) ; le mobile appelle /auth/refresh avec son jeton stocké.
   */
  refresh?: () => Promise<Session | null>;
  locale?: string;
  fetch?: typeof fetch;
}

/** Clé d'idempotence (§6.3) : une par intention utilisateur, réutilisée à chaque nouvel essai. */
export function idempotencyKey(): string {
  const c = (globalThis as { crypto?: { randomUUID?: () => string } }).crypto;
  if (c?.randomUUID) return c.randomUUID();
  return `k-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`;
}

/**
 * Client typé : chemins, paramètres et corps viennent du contrat OpenAPI de l'API.
 * Ajoute le jeton, la langue, renouvelle la session une fois sur 401, et convertit les erreurs.
 */
export function createFasoRentClient(opts: ClientOptions) {
  const client = createClient<paths>({ baseUrl: opts.baseUrl, fetch: opts.fetch });
  const retried = new WeakSet<Request>();
  const auth: Middleware = {
    async onRequest({ request }) {
      const s = await opts.getSession?.();
      if (s?.accessToken && !request.headers.has('Authorization'))
        request.headers.set('Authorization', `Bearer ${s.accessToken}`);
      if (opts.locale) request.headers.set('Accept-Language', opts.locale);
      return request;
    },
    async onResponse({ request, response }) {
      if (
        response.status === 401 &&
        opts.refresh &&
        !retried.has(request) &&
        !request.url.includes('/auth/')
      ) {
        const s = await opts.refresh();
        if (s) {
          const again = new Request(request, { headers: new Headers(request.headers) });
          again.headers.set('Authorization', `Bearer ${s.accessToken}`);
          retried.add(again);
          return (opts.fetch ?? fetch)(again);
        }
      }
      return response;
    },
  };
  client.use(auth);
  return client;
}

export type FasoRentClient = ReturnType<typeof createFasoRentClient>;

/** Lève FasoRentError si la réponse est une erreur ; renvoie les données sinon. */
export async function unwrap<T>(p: Promise<{ data?: T; error?: unknown; response: Response }>): Promise<T> {
  const { data, error, response } = await p;
  if (error !== undefined || !response.ok) {
    const e = (error as ApiErrorBody | undefined)?.error;
    throw new FasoRentError(
      response.status,
      e?.code ?? 'HTTP_' + response.status,
      e?.message ?? response.statusText,
      e?.details,
      e?.requestId,
    );
  }
  return data as T;
}
