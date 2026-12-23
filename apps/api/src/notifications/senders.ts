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
