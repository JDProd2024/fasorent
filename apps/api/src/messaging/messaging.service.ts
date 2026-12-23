import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { BOOKING_FIRM, ErrorCode } from '@fasorent/types';
import { ApiError } from '../common/api-error';
import { emitEvent } from '../audit/outbox';
import { AuthContext } from '../auth/decorators';
import { MediaService } from '../media/media.service';
import { PrismaService } from '../prisma/prisma.service';
import { maskContacts } from './mask';

/** Limites anti-spam (§8.2). */
export const MESSAGING_LIMITS = { newConversationsPerDay: 20, messagesPerMinute: 20 } as const;

const FIRM = [...BOOKING_FIRM, 'COMPLETED', 'DISPUTED'] as const;

/**
 * Messagerie privée (§8.2) : seuls les membres lisent et écrivent (403 sinon), coordonnées masquées
 * tant qu'aucune réservation ferme ne lie les deux personnes (A-23), blocage, anti-spam.
 */
@Injectable()
export class MessagingService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly media: MediaService,
  ) {}

  async start(auth: AuthContext, dto: { listingId?: string; bookingId?: string; message: string }) {
    if (Boolean(dto.listingId) === Boolean(dto.bookingId))
      throw ApiError.badRequest(ErrorCode.VALIDATION_FAILED, 'listingId ou bookingId, l’un des deux');
    let other: string;
    let listingId: string | null = null;
    let bookingId: string | null = null;
    if (dto.bookingId) {
      const b = await this.prisma.booking.findUnique({ where: { id: dto.bookingId } });
      if (!b || (b.renterUserId !== auth.userId && b.ownerUserId !== auth.userId))
        throw ApiError.notFound('Réservation introuvable');
      other = b.renterUserId === auth.userId ? b.ownerUserId : b.renterUserId;
      bookingId = b.id;
    } else {
      const l = await this.prisma.listing.findFirst({
        where: { id: dto.listingId, status: 'PUBLISHED', deletedAt: null },
      });
      if (!l) throw ApiError.notFound('Annonce introuvable');
      if (l.ownerUserId === auth.userId)
        throw ApiError.unprocessable(ErrorCode.VALIDATION_FAILED, 'On ne s’écrit pas à soi-même');
      other = l.ownerUserId;
      listingId = l.id;
    }
    const existing = await this.prisma.conversation.findFirst({
      where: {
        listingId,
        bookingId,
        AND: [
          { conversationMembers: { some: { userId: auth.userId } } },
          { conversationMembers: { some: { userId: other } } },
        ],
      },
    });
    if (existing) return this.send(auth, existing.id, { body: dto.message });
    const since = new Date(Date.now() - 86_400_000);
    const recent = await this.prisma.conversationMember.count({
      where: {
        userId: auth.userId,
        conversation: { createdAt: { gte: since }, messages: { some: { senderUserId: auth.userId } } },
      },
    });
    if (recent >= MESSAGING_LIMITS.newConversationsPerDay)
      throw ApiError.tooMany(ErrorCode.RATE_LIMITED, 'Trop de nouvelles conversations aujourd’hui');
    const c = await this.prisma.conversation.create({
      data: {
        listingId,
        bookingId,
        conversationMembers: { create: [{ userId: auth.userId }, { userId: other }] },
      },
    });
    return this.send(auth, c.id, { body: dto.message });
  }

  async list(auth: AuthContext) {
    const rows = await this.prisma.conversation.findMany({
      where: { conversationMembers: { some: { userId: auth.userId } } },
      include: {
        conversationMembers: {
          include: { user: { select: { id: true, userProfile: { select: { displayName: true } } } } },
        },
        messages: { orderBy: { createdAt: 'desc' }, take: 1 },
        listing: { select: { id: true, title: true } },
      },
      orderBy: { lastMessageAt: { sort: 'desc', nulls: 'last' } },
      take: 100,
    });
    return Promise.all(
      rows.map(async (c) => {
        const me = c.conversationMembers.find((m) => m.userId === auth.userId)!;
        const unread = await this.prisma.message.count({
          where: {
            conversationId: c.id,
            senderUserId: { not: auth.userId },
            deletedAt: null,
            ...(me.lastReadAt ? { createdAt: { gt: me.lastReadAt } } : {}),
          },
        });
        return {
          id: c.id,
          listing: c.listing,
          bookingId: c.bookingId,
          members: c.conversationMembers.map((m) => ({
            id: m.user.id,
            displayName: m.user.userProfile?.displayName ?? null,
          })),
          lastMessage: c.messages[0] ? this.view(c.messages[0]) : null,
          unread,
          blocked: Boolean(me.blockedAt),
        };
      }),
    );
  }

  async messages(auth: AuthContext, id: string, before?: string) {
    await this.member(auth, id);
    const rows = await this.prisma.message.findMany({
      where: {
        conversationId: id,
        deletedAt: null,
        moderation: { not: 'HIDDEN' },
        ...(before ? { createdAt: { lt: new Date(before) } } : {}),
      },
      include: { messageAttachments: { select: { mediaId: true } } },
      orderBy: { createdAt: 'desc' },
      take: 50,
    });
    return rows
      .reverse()
      .map((m) => ({ ...this.view(m), attachments: m.messageAttachments.map((a) => a.mediaId) }));
  }

  async send(auth: AuthContext, id: string, dto: { body: string; mediaIds?: string[] }) {
    const { members } = await this.member(auth, id);
    const other = members.find((m) => m.userId !== auth.userId);
    // Un blocage, d'un côté comme de l'autre, empêche d'écrire.
    if (members.some((m) => m.blockedAt))
      throw ApiError.forbidden(ErrorCode.USER_BLOCKED, 'Conversation bloquée');
    const minute = await this.prisma.message.count({
      where: { senderUserId: auth.userId, createdAt: { gte: new Date(Date.now() - 60_000) } },
    });
    if (minute >= MESSAGING_LIMITS.messagesPerMinute)
      throw ApiError.tooMany(ErrorCode.RATE_LIMITED, 'Trop de messages, patientez une minute');
    if (dto.mediaIds?.length)
      await this.media.assertUsable(auth.userId, dto.mediaIds, ['EVIDENCE', 'DOCUMENT']);
    const firm = other ? await this.firmBookingBetween(auth.userId, other.userId) : false;
    const masked = firm ? { text: dto.body, masked: false } : maskContacts(dto.body);
    const m = await this.prisma.$transaction(async (tx) => {
      const msg = await tx.message.create({
        data: {
          conversationId: id,
          senderUserId: auth.userId,
          body: masked.text, // l'original n'est pas conservé : rien à divulguer plus tard
          moderation: masked.masked ? 'CONTACT_MASKED' : 'VISIBLE',
          messageAttachments: dto.mediaIds?.length
            ? { create: dto.mediaIds.map((mediaId) => ({ mediaId })) }
            : undefined,
        },
      });
      await tx.conversation.update({ where: { id }, data: { lastMessageAt: msg.createdAt } });
      await tx.conversationMember.update({
        where: { conversationId_userId: { conversationId: id, userId: auth.userId } },
        data: { lastReadAt: msg.createdAt },
      });
      if (other)
        await emitEvent(tx, {
          aggregateType: 'conversation',
          aggregateId: id,
          type: 'message.created',
          payload: { messageId: msg.id, senderUserId: auth.userId, recipientUserId: other.userId },
        });
      return msg;
    });
    return { conversationId: id, ...this.view(m) };
  }

  async read(auth: AuthContext, id: string) {
    await this.member(auth, id);
    await this.prisma.conversationMember.update({
      where: { conversationId_userId: { conversationId: id, userId: auth.userId } },
      data: { lastReadAt: new Date() },
    });
  }

  async block(auth: AuthContext, id: string, blocked: boolean) {
    await this.member(auth, id);
    await this.prisma.conversationMember.update({
      where: { conversationId_userId: { conversationId: id, userId: auth.userId } },
      data: { blockedAt: blocked ? new Date() : null },
    });
  }

  private async member(auth: AuthContext, id: string) {
    const members = await this.prisma.conversationMember.findMany({ where: { conversationId: id } });
    if (!members.length) throw ApiError.notFound('Conversation introuvable');
    if (!members.some((m) => m.userId === auth.userId))
      throw ApiError.forbidden(
        ErrorCode.CONVERSATION_FORBIDDEN,
        'Vous n’êtes pas membre de cette conversation',
      );
    return { members };
  }

  private async firmBookingBetween(a: string, b: string): Promise<boolean> {
    const n = await this.prisma.booking.count({
      where: {
        status: { in: [...FIRM] },
        OR: [
          { renterUserId: a, ownerUserId: b },
          { renterUserId: b, ownerUserId: a },
        ],
      },
    });
    return n > 0;
  }

  private view(m: Prisma.MessageGetPayload<object>) {
    return {
      id: m.id,
      senderUserId: m.senderUserId,
      body: m.body,
      masked: m.moderation === 'CONTACT_MASKED',
      createdAt: m.createdAt,
    };
  }
}
