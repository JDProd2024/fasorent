import { NotificationChannel } from '@prisma/client';

export interface Recipient {
  id: string;
  phone: string;
  email: string | null;
  emailVerifiedAt: Date | null;
  pushTokens: string[];
}

export interface ChannelSender {
  readonly channel: NotificationChannel;
  /** Le destinataire est-il joignable sur ce canal ? */
  reachable(r: Recipient): boolean;
  send(r: Recipient, title: string, body: string): Promise<string | null>;
}

export const CHANNEL_SENDERS = Symbol('CHANNEL_SENDERS');

/** Push et e-mail simulés (développement, tests) : refusés en staging et production par la configuration. */
export class ConsoleChannelSender implements ChannelSender {
  readonly sent: { to: string; title: string; body: string }[] = [];
  constructor(readonly channel: 'PUSH' | 'EMAIL') {}

  reachable(r: Recipient): boolean {
    return this.channel === 'PUSH' ? r.pushTokens.length > 0 : Boolean(r.email && r.emailVerifiedAt);
  }

  async send(r: Recipient, title: string, body: string): Promise<string | null> {
    this.sent.push({ to: this.channel === 'PUSH' ? r.pushTokens.join(',') : r.email!, title, body });
    return null;
  }
}

type FetchLike = (
  url: string,
  init: { method: string; headers: Record<string, string>; body: string },
) => Promise<{
  ok: boolean;
  status: number;
  json(): Promise<unknown>;
}>;

interface ExpoTicket {
  status: 'ok' | 'error';
  id?: string;
  message?: string;
  details?: { error?: string };
}

/**
 * Push réel par le service d'Expo (relais FCM et APNs) : un message par appareil, 100 par appel.
 * Les jetons refusés comme « DeviceNotRegistered » sont signalés pour être retirés.
 */
export class ExpoPushSender implements ChannelSender {
  readonly channel = 'PUSH' as const;
  static readonly URL = 'https://exp.host/--/api/v2/push/send';

  constructor(
    private readonly accessToken: string | undefined,
    private readonly onDeadToken: (token: string) => Promise<void> = async () => undefined,
    private readonly http: FetchLike = fetch as unknown as FetchLike,
  ) {}

  reachable(r: Recipient): boolean {
    return r.pushTokens.some((t) => /^Expo(nent)?PushToken\[.+\]$/.test(t));
  }

  async send(r: Recipient, title: string, body: string): Promise<string | null> {
    const tokens = r.pushTokens.filter((t) => /^Expo(nent)?PushToken\[.+\]$/.test(t));
    const ids: string[] = [];
    for (let i = 0; i < tokens.length; i += 100) {
      const batch = tokens.slice(i, i + 100);
      const res = await this.http(ExpoPushSender.URL, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json',
          ...(this.accessToken ? { Authorization: `Bearer ${this.accessToken}` } : {}),
        },
        body: JSON.stringify(batch.map((to) => ({ to, title, body, sound: 'default', priority: 'high' }))),
      });
      if (!res.ok) throw new Error(`Expo push : HTTP ${res.status}`);
      const { data } = (await res.json()) as { data: ExpoTicket[] };
      for (const [k, t] of data.entries()) {
        if (t.status === 'ok' && t.id) ids.push(t.id);
        else if (t.details?.error === 'DeviceNotRegistered') await this.onDeadToken(batch[k]!);
      }
    }
    if (tokens.length && !ids.length) throw new Error('Expo push : aucun appareil joint');
    return ids[0] ?? null;
  }
}
