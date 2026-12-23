import { Inject, Injectable, Logger } from '@nestjs/common';
import { NotificationChannel, OutboxEvent, Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { SMS_SENDER, SmsSender } from '../sms/sms.sender';
import { CHANNEL_SENDERS, ChannelSender, Recipient } from './senders';
import { Audience, TEMPLATES } from './templates';

type Payload = Record<string, unknown>;

/**
 * Notifications multicanal (§8.2). Consommateur de l'outbox : chaque événement devient une
 * notification par destinataire et par canal, selon les préférences. L'unicité
 * (événement, destinataire, canal) garantit l'absence de doublon même si l'événement est traité
 * deux fois (reprise après panne, deux instances).
 */
@Injectable()
export class NotificationsService {
  private readonly logger = new Logger(NotificationsService.name);

  constructor(
    private readonly prisma: PrismaService,
    @Inject(SMS_SENDER) private readonly sms: SmsSender,
    @Inject(CHANNEL_SENDERS) private readonly senders: ChannelSender[],
  ) {}

  /** Traite un lot d'événements en attente ; renvoie le nombre d'événements traités. */
  async dispatch(limit = 200): Promise<number> {
    const events = await this.prisma.outboxEvent.findMany({
      where: { publishedAt: null, attempts: { lt: 10 } },
      orderBy: { createdAt: 'asc' },
      take: limit,
    });
    for (const e of events) {
      try {
        await this.handle(e);
        await this.prisma.outboxEvent.update({ where: { id: e.id }, data: { publishedAt: new Date() } });
      } catch (err) {
        this.logger.error(`Événement ${e.id} (${e.type}) : ${(err as Error).message}`);
        await this.prisma.outboxEvent.update({
          where: { id: e.id },
          data: { attempts: { increment: 1 }, lastError: (err as Error).message.slice(0, 500) },
        });
      }
    }
    return events.length;
  }

  async handle(e: OutboxEvent): Promise<void> {
    const t = TEMPLATES[e.type];
    if (!t) return;
    const payload = (e.payload ?? {}) as Payload;
    const { userIds, ref } = await this.resolve(e, payload, t.audience);
    for (const userId of new Set(userIds)) {
      const u = await this.prisma.user.findUnique({
        where: { id: userId },
        include: { pushDevices: { select: { token: true } } },
      });
      if (!u || u.status !== 'ACTIVE' || u.deletedAt) continue;
      const prefs = await this.prisma.notificationPreference.findMany({
        where: { userId, type: { in: [e.type, '*'] } },
      });
      const enabled = (c: NotificationChannel, byDefault: boolean) => {
        const exact = prefs.find((p) => p.type === e.type && p.channel === c);
        const any = prefs.find((p) => p.type === '*' && p.channel === c);
        return exact?.enabled ?? any?.enabled ?? byDefault;
      };
      const recipient: Recipient = {
        id: u.id,
        phone: u.phone,
        email: u.email,
        emailVerifiedAt: u.emailVerifiedAt,
        pushTokens: u.pushDevices.map((d) => d.token),
      };
      const body = t.body(ref);
      const channels: NotificationChannel[] = ['IN_APP', ...t.channels];
      for (const channel of channels) {
        if (!enabled(channel, true)) continue;
        const sender = this.senders.find((s) => s.channel === channel);
        if (channel !== 'IN_APP' && channel !== 'SMS' && (!sender || !sender.reachable(recipient))) continue;
        let n;
        try {
          n = await this.prisma.notification.create({
            data: {
              userId,
              type: e.type,
              channel,
              status: channel === 'IN_APP' ? 'SENT' : 'QUEUED',
              sentAt: channel === 'IN_APP' ? new Date() : null,
              payload: { title: t.title, body, ref, ...this.links(e, payload) } as Prisma.InputJsonValue,
              sourceEventId: e.id,
            },
          });
        } catch (err) {
          if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') continue; // déjà notifié
          throw err;
        }
        if (channel === 'IN_APP') continue;
        try {
          const providerRef =
            channel === 'SMS'
              ? (await this.sms.send(u.phone, body), null)
              : await sender!.send(recipient, t.title, body);
          await this.prisma.notification.update({
            where: { id: n.id },
            data: { status: 'SENT', sentAt: new Date(), providerRef },
          });
        } catch (err) {
          await this.prisma.notification.update({ where: { id: n.id }, data: { status: 'FAILED' } });
          this.logger.warn(`Envoi ${channel} à ${userId} échoué : ${(err as Error).message}`);
        }
      }
    }
  }

  private async resolve(
    e: OutboxEvent,
    p: Payload,
    audience: Audience,
  ): Promise<{ userIds: string[]; ref: string }> {
    const str = (k: string) => (typeof p[k] === 'string' ? (p[k] as string) : undefined);
    if (audience === 'recipient')
      return { userIds: [str('recipientUserId')].filter(Boolean) as string[], ref: '' };
    if (audience === 'payee') {
      const po = await this.prisma.payout.findUnique({
        where: { id: e.aggregateId },
        include: { payoutAccount: true },
      });
      if (!po) return { userIds: [], ref: '' };
      if (po.payoutAccount.userId) return { userIds: [po.payoutAccount.userId], ref: '' };
      const managers = await this.prisma.organizationMember.findMany({
        where: { organizationId: po.payoutAccount.organizationId!, role: 'OWNER' },
      });
      return { userIds: managers.map((m) => m.userId), ref: '' };
    }
    const bookingId = e.aggregateType === 'booking' ? e.aggregateId : (str('bookingId') ?? null);
    const b = bookingId ? await this.prisma.booking.findUnique({ where: { id: bookingId } }) : null;
    const ref = b?.reference ?? '';
    if (audience === 'subject') return { userIds: [str('subjectUserId')].filter(Boolean) as string[], ref };
    if (!b) return { userIds: [], ref };
    const ids =
      audience === 'renter'
        ? [b.renterUserId]
        : audience === 'owner'
          ? [b.ownerUserId]
          : [b.renterUserId, b.ownerUserId];
    // L'auteur d'une action n'est pas notifié de sa propre action.
    const actor = str('actorUserId');
    return { userIds: ids.filter((id) => id !== actor), ref };
  }

  private links(e: OutboxEvent, p: Payload) {
    if (e.type === 'message.created') return { conversationId: e.aggregateId };
    const bookingId = e.aggregateType === 'booking' ? e.aggregateId : p.bookingId;
    return bookingId ? { bookingId } : {};
  }

  // ───────────────────────────── API utilisateur ─────────────────────────────

  async list(userId: string, unreadOnly: boolean, before?: string) {
    const rows = await this.prisma.notification.findMany({
      where: {
        userId,
        channel: 'IN_APP',
        ...(unreadOnly ? { readAt: null } : {}),
        ...(before ? { createdAt: { lt: new Date(before) } } : {}),
      },
      orderBy: { createdAt: 'desc' },
      take: 50,
    });
    const unread = await this.prisma.notification.count({
      where: { userId, channel: 'IN_APP', readAt: null },
    });
    return {
      unread,
      items: rows.map((n) => ({
        id: n.id,
        type: n.type,
        ...(n.payload as object),
        readAt: n.readAt,
        createdAt: n.createdAt,
      })),
    };
  }

  async markRead(userId: string, id?: string) {
    await this.prisma.notification.updateMany({
      where: { userId, channel: 'IN_APP', readAt: null, ...(id ? { id } : {}) },
      data: { readAt: new Date(), status: 'READ' },
    });
  }

  async preferences(userId: string) {
    const rows = await this.prisma.notificationPreference.findMany({ where: { userId } });
    return {
      types: Object.keys(TEMPLATES),
      defaults: Object.fromEntries(Object.entries(TEMPLATES).map(([k, t]) => [k, ['IN_APP', ...t.channels]])),
      preferences: rows.map(({ type, channel, enabled }) => ({ type, channel, enabled })),
    };
  }

  async setPreferences(
    userId: string,
    prefs: { type: string; channel: NotificationChannel; enabled: boolean }[],
  ) {
    await this.prisma.$transaction(
      prefs.map((p) =>
        this.prisma.notificationPreference.upsert({
          where: { userId_type_channel: { userId, type: p.type, channel: p.channel } },
          update: { enabled: p.enabled },
          create: { userId, type: p.type, channel: p.channel, enabled: p.enabled },
        }),
      ),
    );
    return this.preferences(userId);
  }

  async registerDevice(userId: string, token: string, platform: string) {
    await this.prisma.pushDevice.upsert({
      where: { token },
      update: { userId, platform, lastSeenAt: new Date() },
      create: { userId, token, platform },
    });
  }

  async removeDevice(userId: string, token: string) {
    await this.prisma.pushDevice.deleteMany({ where: { userId, token } });
  }
}
