import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { ErrorCode } from '@fasorent/types';
import { ApiError } from '../common/api-error';
import { emitEvent } from '../audit/outbox';
import { AuthContext } from '../auth/decorators';
import { BookingsService } from '../bookings/bookings.service';
import { PrismaService } from '../prisma/prisma.service';

/** Délai pour laisser un avis ; à son terme, les avis en attente sont publiés (A-24). */
export const REVIEW_WINDOW_DAYS = 14;

/**
 * Avis (§8.3) : seulement après une location réelle et terminée, un par sens, en double aveugle
 * (aucun des deux ne voit l'avis de l'autre avant d'avoir donné le sien ou avant la fin du délai).
 */
@Injectable()
export class ReviewsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly bookings: BookingsService,
  ) {}

  async create(auth: AuthContext, bookingId: string, dto: { rating: number; comment?: string }) {
    const { booking, role } = await this.bookings.loadParty(auth, bookingId);
    if (booking.status !== 'COMPLETED')
      throw ApiError.unprocessable(
        ErrorCode.REVIEW_NOT_ALLOWED,
        'Avis possible seulement après une location terminée',
      );
    if (booking.endsAt.getTime() + REVIEW_WINDOW_DAYS * 86_400_000 < Date.now())
      throw ApiError.unprocessable(
        ErrorCode.REVIEW_NOT_ALLOWED,
        `Délai de ${REVIEW_WINDOW_DAYS} jours dépassé`,
      );
    const direction = role === 'renter' ? 'RENTER_TO_OWNER' : 'OWNER_TO_RENTER';
    const item = await this.prisma.bookingItem.findFirst({
      where: { bookingId },
      select: { listingId: true },
    });
    try {
      await this.prisma.$transaction(async (tx) => {
        await tx.review.create({
          data: {
            bookingId,
            authorUserId: auth.userId,
            subjectUserId: role === 'renter' ? booking.ownerUserId : booking.renterUserId,
            listingId: direction === 'RENTER_TO_OWNER' ? item?.listingId : null,
            direction,
            rating: dto.rating,
            comment: dto.comment,
          },
        });
        // Les deux avis sont donnés : publication simultanée.
        if ((await tx.review.count({ where: { bookingId, status: 'PENDING_PUBLICATION' } })) === 2)
          await this.publish(tx, { bookingId });
      });
    } catch (e) {
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002')
        throw ApiError.conflict(ErrorCode.REVIEW_NOT_ALLOWED, 'Avis déjà donné pour cette location');
      throw e;
    }
    return this.forBooking(auth, bookingId);
  }

  /** Avis d'une réservation vus par une partie : le sien toujours, celui de l'autre une fois publié. */
  async forBooking(auth: AuthContext, bookingId: string) {
    await this.bookings.loadParty(auth, bookingId);
    const rows = await this.prisma.review.findMany({ where: { bookingId } });
    return rows
      .filter((r) => r.authorUserId === auth.userId || r.status === 'PUBLISHED')
      .map((r) => ({
        id: r.id,
        direction: r.direction,
        rating: r.rating,
        comment: r.comment,
        status: r.status,
        mine: r.authorUserId === auth.userId,
        publishedAt: r.publishedAt,
      }));
  }

  async publicFor(where: { subjectUserId?: string; listingId?: string }) {
    const filter = { ...where, status: 'PUBLISHED' as const };
    const [rows, agg] = await Promise.all([
      this.prisma.review.findMany({
        where: filter,
        include: { author: { select: { userProfile: { select: { displayName: true } } } } },
        orderBy: { publishedAt: 'desc' },
        take: 50,
      }),
      this.prisma.review.aggregate({ where: filter, _avg: { rating: true }, _count: true }),
    ]);
    return {
      average: agg._avg.rating ? Math.round(agg._avg.rating * 10) / 10 : null,
      count: agg._count,
      items: rows.map((r) => ({
        id: r.id,
        rating: r.rating,
        comment: r.comment,
        direction: r.direction,
        author: r.author.userProfile?.displayName ?? null,
        publishedAt: r.publishedAt,
      })),
    };
  }

  /** Fin du délai : les avis restés seuls sont publiés. */
  async publishDue(now = new Date(Date.now())): Promise<number> {
    const due = await this.prisma.review.findMany({
      where: {
        status: 'PENDING_PUBLICATION',
        booking: { endsAt: { lt: new Date(now.getTime() - REVIEW_WINDOW_DAYS * 86_400_000) } },
      },
      select: { bookingId: true },
      distinct: ['bookingId'],
    });
    for (const d of due) await this.prisma.$transaction((tx) => this.publish(tx, { bookingId: d.bookingId }));
    return due.length;
  }

  private async publish(tx: Prisma.TransactionClient, where: { bookingId: string }) {
    const pending = await tx.review.findMany({ where: { ...where, status: 'PENDING_PUBLICATION' } });
    for (const r of pending) {
      await tx.review.update({ where: { id: r.id }, data: { status: 'PUBLISHED', publishedAt: new Date() } });
      await emitEvent(tx, {
        aggregateType: 'booking',
        aggregateId: r.bookingId,
        type: 'review.published',
        payload: { reviewId: r.id, subjectUserId: r.subjectUserId },
      });
    }
  }
}
