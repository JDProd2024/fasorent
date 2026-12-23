/**
 * File d'envoi hors ligne (§10.1, A-26). Une action faite sans réseau (message, constat, déclaration)
 * est rangée avec sa clé d'idempotence, puis rejouée dans l'ordre au retour du réseau. Le serveur
 * reconnaît la clé : rejouer deux fois la même action ne crée jamais de doublon.
 *
 * Indépendante de la plateforme : le mobile fournit un stockage AsyncStorage, le web localStorage.
 */
export interface QueueStorage {
  getItem(key: string): Promise<string | null> | string | null;
  setItem(key: string, value: string): Promise<void> | void;
}

export interface QueuedAction {
  id: string;
  method: 'POST' | 'PATCH' | 'PUT' | 'DELETE';
  path: string;
  body?: unknown;
  idempotencyKey: string;
  createdAt: number;
  attempts: number;
  lastError?: string;
}

export type Sender = (a: QueuedAction) => Promise<{ status: number; body?: unknown }>;

export interface FlushResult {
  sent: string[];
  failed: { id: string; status: number; error?: string }[];
  remaining: number;
}

const KEY = 'fasorent.offline-queue.v1';

export class OfflineQueue {
  private flushing: Promise<FlushResult> | null = null;

  constructor(
    private readonly storage: QueueStorage,
    private readonly send: Sender,
    private readonly opts: { maxAttempts?: number; newKey?: () => string } = {},
  ) {}

  async list(): Promise<QueuedAction[]> {
    const raw = await this.storage.getItem(KEY);
    return raw ? (JSON.parse(raw) as QueuedAction[]) : [];
  }

  private async save(items: QueuedAction[]): Promise<void> {
    await this.storage.setItem(KEY, JSON.stringify(items));
  }

  /** Range une action ; la clé d'idempotence est fixée maintenant et ne changera plus. */
  async enqueue(
    a: Pick<QueuedAction, 'method' | 'path' | 'body'> & { idempotencyKey?: string },
  ): Promise<QueuedAction> {
    const key =
      a.idempotencyKey ??
      this.opts.newKey?.() ??
      `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
    const item: QueuedAction = {
      id: key,
      method: a.method,
      path: a.path,
      body: a.body,
      idempotencyKey: key,
      createdAt: Date.now(),
      attempts: 0,
    };
    const items = await this.list();
    if (!items.some((i) => i.idempotencyKey === key)) await this.save([...items, item]);
    return item;
  }

  /**
   * Rejoue la file dans l'ordre. Un seul rejeu à la fois (deux appels simultanés partagent le même).
   * - 2xx, ou 409 lié à l'idempotence : l'action est faite, elle sort de la file ;
   * - 4xx définitif : sort de la file et est signalée (l'utilisateur doit corriger) ;
   * - réseau coupé, 5xx, 429 : on s'arrête et on garde la suite pour plus tard (ordre préservé).
   */
  flush(): Promise<FlushResult> {
    this.flushing ??= this.doFlush().finally(() => (this.flushing = null));
    return this.flushing;
  }

  private async doFlush(): Promise<FlushResult> {
    const result: FlushResult = { sent: [], failed: [], remaining: 0 };
    let items = await this.list();
    while (items.length) {
      const a = items[0]!;
      let status: number;
      let body: unknown;
      try {
        ({ status, body } = await this.send(a));
      } catch (e) {
        a.attempts++;
        a.lastError = (e as Error).message;
        break;
      }
      if (status >= 200 && status < 300) result.sent.push(a.id);
      else if (status === 429 || status >= 500 || status === 0) {
        a.attempts++;
        a.lastError = `HTTP ${status}`;
        if (a.attempts < (this.opts.maxAttempts ?? 20)) break;
        result.failed.push({ id: a.id, status, error: 'abandon après trop d’essais' });
      } else {
        const code = (body as { error?: { code?: string } } | undefined)?.error?.code;
        if (status === 409 && code === 'CONFLICT' && a.attempts++ < 3) break; // premier envoi encore en cours : réessayer plus tard
        result.failed.push({ id: a.id, status, error: code });
      }
      items = items.slice(1);
      await this.save(items);
    }
    await this.save(items);
    result.remaining = items.length;
    return result;
  }
}
