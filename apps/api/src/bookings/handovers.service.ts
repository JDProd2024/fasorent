import { Injectable } from '@nestjs/common';
import { DeliveryStatus, HandoverKind } from '@prisma/client';
import { ErrorCode, LATE_PENALTY_MAX_DAYS, Permission } from '@fasorent/types';
import { ApiError } from '../common/api-error';
import { RequestMeta } from '../common/request-context';
import { AuditService } from '../audit/audit.service';
import { emitEvent } from '../audit/outbox';
import { AuthContext } from '../auth/decorators';
import { ContractsService } from '../contracts/contracts.service';
import { MediaService } from '../media/media.service';
import { PrismaService } from '../prisma/prisma.service';
import { RbacService } from '../rbac/rbac.service';
import { BookingsService, json } from './bookings.service';
import { DeliveryUpdateDto, HandoverDto } from './dto';

const NEXT_DELIVERY: Partial<Record<DeliveryStatus, DeliveryStatus[]>> = {
  PLANNED: ['IN_TRANSIT', 'DELIVERED', 'FAILED'],
  IN_TRANSIT: ['DELIVERED', 'FAILED'],
  FAILED: ['IN_TRANSIT'],
};

/**
 * Remise, restitution (§7.2) et livraison (§7.3). Le constat est établi par une partie, avec photos
 * privées, puis validé par l'autre : la location démarre quand le constat de remise est validé
 * par les deux, et se termine quand celui de restitution l'est.
 */
@Injectable()
export class HandoversService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly bookings: BookingsService,
    private readonly contracts: ContractsService,
    private readonly media: MediaService,
    private readonly rbac: RbacService,
    private readonly audit: AuditService,
  ) {}

  async record(
    auth: AuthContext,
    bookingId: string,
    kind: HandoverKind,
    dto: HandoverDto,
    meta: RequestMeta,
  ) {
    const { booking, role } = await this.bookings.loadParty(auth, bookingId);
    if (kind === 'CHECKOUT') {
      if (booking.status !== 'CONFIRMED')
        throw ApiError.conflict(
          ErrorCode.INVALID_TRANSITION,
          'La remise suit la confirmation de la réservation',
        );
      if (!(await this.contracts.fullySigned(bookingId)))
        throw ApiError.conflict(
          ErrorCode.CONTRACT_NOT_READY,
          'Le contrat doit être signé par les deux parties avant la remise',
        );
    } else {
      if (!['ACTIVE', 'OVERDUE'].includes(booking.status))
        throw ApiError.conflict(ErrorCode.INVALID_TRANSITION, 'La restitution suit la remise');
    }
    await this.media.assertUsable(auth.userId, dto.mediaIds, ['EVIDENCE']);
    const occurredAt = dto.occurredAt ? new Date(dto.occurredAt) : new Date();
    if (occurredAt.getTime() > Date.now() + 5 * 60_000)
      throw ApiError.unprocessable(ErrorCode.VALIDATION_FAILED, 'Date du constat dans le futur');
    try {
      await this.prisma.handover.create({
        data: {
          bookingId,
          kind,
          occurredAt,
          place: dto.place,
          presentPersons: dto.presentPersons,
          conditionReport: dto.conditionReport as object,
          damagesDeclared: dto.damagesDeclared,
          comments: dto.comments,
          recordedById: auth.userId,
          [role === 'renter' ? 'renterValidatedAt' : 'ownerValidatedAt']: new Date(),
          handoverMedia: { create: dto.mediaIds.map((mediaId) => ({ mediaId })) },
        },
      });
    } catch (e) {
      if ((e as { code?: string }).code === 'P2002')
        throw ApiError.conflict(ErrorCode.CONFLICT, 'Constat déjà établi : l’autre partie doit le valider');
      throw e;
    }
    await this.audit.log(
      {
        event: `handover.${kind.toLowerCase()}.recorded`,
        actorUserId: auth.userId,
        resourceType: 'booking',
        resourceId: bookingId,
      },
      meta,
    );
    return this.list(auth, bookingId);
  }

  async validate(auth: AuthContext, bookingId: string, kind: HandoverKind, meta: RequestMeta) {
    const { booking, role } = await this.bookings.loadParty(auth, bookingId);
    const h = await this.prisma.handover.findUnique({ where: { bookingId_kind: { bookingId, kind } } });
    if (!h) throw ApiError.notFound('Constat introuvable');
    const field = role === 'renter' ? 'renterValidatedAt' : 'ownerValidatedAt';
    if (h[field]) throw ApiError.conflict(ErrorCode.CONFLICT, 'Constat déjà validé de votre côté');
    const actor = role;
    await this.prisma.$transaction(async (tx) => {
      await tx.handover.update({ where: { id: h.id }, data: { [field]: new Date() } });
      if (kind === 'CHECKOUT') {
        await this.bookings.moveIn(tx, booking, 'start', actor, auth.userId, 'ACTIVE', {
          startedAt: h.occurredAt,
        });
        await tx.delivery.updateMany({
          where: { bookingId, direction: 'outbound', status: 'DELIVERED' },
          data: { status: 'RECEIVED', receivedConfirmedAt: new Date() },
        });
      } else {
        const penalty = await this.bookings.latePenalty(booking, h.occurredAt, LATE_PENALTY_MAX_DAYS);
        await this.bookings.moveIn(tx, booking, 'complete', actor, auth.userId, 'COMPLETED', {
          returnedAt: h.occurredAt,
          completedAt: new Date(),
          latePenaltyAmount: penalty,
        });
        // Restitution anticipée : les unités redeviennent libres après le délai de préparation.
        if (h.occurredAt < booking.endsAt) {
          const items = await tx.bookingItem.findMany({
            where: { bookingId },
            include: { listing: { select: { preparationMinutes: true } } },
          });
          const prep = Math.max(0, ...items.map((i) => i.listing.preparationMinutes));
          const until = new Date(
            Math.max(h.occurredAt.getTime(), booking.startsAt.getTime() + 60_000) + prep * 60_000,
          );
          await tx.assetOccupancy.updateMany({
            where: { bookingItem: { bookingId }, releasedAt: null },
            data: { endsAt: until },
          });
        }
        if (penalty > 0n)
          await emitEvent(tx, {
            aggregateType: 'booking',
            aggregateId: bookingId,
            type: 'booking.late_penalty',
            payload: { amount: Number(penalty) },
          });
      }
    });
    await this.audit.log(
      {
        event: `handover.${kind.toLowerCase()}.validated`,
        actorUserId: auth.userId,
        resourceType: 'booking',
        resourceId: bookingId,
      },
      meta,
    );
    return this.list(auth, bookingId);
  }

  async list(auth: AuthContext, bookingId: string) {
    await this.bookings.loadParty(auth, bookingId);
    const rows = await this.prisma.handover.findMany({
      where: { bookingId },
      include: { handoverMedia: { include: { media: true } } },
      orderBy: { createdAt: 'asc' },
    });
    return json(
      await Promise.all(
        rows.map(async ({ handoverMedia, ...h }) => ({
          ...h,
          photos: await Promise.all(
            handoverMedia.map(async (m) => ({
              mediaId: m.mediaId,
              url: await this.media.signedUrl(m.media),
            })),
          ),
        })),
      ),
    );
  }

  // ───────────────────────────── Livraisons ─────────────────────────────

  async deliveries(auth: AuthContext, bookingId: string) {
    await this.bookings.loadParty(auth, bookingId);
    return json(await this.prisma.delivery.findMany({ where: { bookingId }, orderBy: { direction: 'asc' } }));
  }

  /** File des livraisons confiées aux partenaires (A-25 : compte avec un rôle, sans API). */
  async partnerQueue(status?: DeliveryStatus) {
    return json(
      await this.prisma.delivery.findMany({
        where: { mode: 'PARTNER', status: status ?? { in: ['PLANNED', 'IN_TRANSIT', 'FAILED'] } },
        include: {
          booking: { select: { reference: true, startsAt: true, endsAt: true, status: true } },
          zone: { select: { name: true, city: true } },
        },
        orderBy: { scheduledAt: 'asc' },
        take: 200,
      }),
    );
  }

  async updateDelivery(auth: AuthContext, id: string, dto: DeliveryUpdateDto, meta: RequestMeta) {
    const d = await this.prisma.delivery.findUnique({ where: { id }, include: { booking: true } });
    if (!d) throw ApiError.notFound('Livraison introuvable');
    if (d.mode === 'OWNER') {
      // Le propriétaire livre à l'aller ; au retour, c'est lui qui vient chercher le bien.
      const { role } = await this.bookings.loadParty(auth, d.bookingId);
      if (role !== 'owner')
        throw ApiError.forbidden(ErrorCode.FORBIDDEN, 'Livraison assurée par le propriétaire');
    } else if (d.mode === 'PARTNER') {
      const r = this.rbac.check(await this.rbac.access(auth.userId), Permission.DELIVERIES_HANDLE, auth.mfa);
      if (r !== 'granted') throw ApiError.notFound('Livraison introuvable');
    } else
      throw ApiError.conflict(ErrorCode.INVALID_TRANSITION, 'Retrait sur place : pas de suivi de livraison');
    if (!['CONFIRMED', 'ACTIVE', 'OVERDUE'].includes(d.booking.status))
      throw ApiError.conflict(ErrorCode.INVALID_TRANSITION, 'Réservation non confirmée');
    if (!NEXT_DELIVERY[d.status]?.includes(dto.status))
      throw ApiError.conflict(
        ErrorCode.INVALID_TRANSITION,
        `Livraison ${d.status} → ${dto.status} impossible`,
      );
    if (dto.status === 'DELIVERED') {
      if (!dto.proofMediaId)
        throw ApiError.unprocessable(ErrorCode.VALIDATION_FAILED, 'Photo de remise obligatoire');
      await this.media.assertUsable(auth.userId, [dto.proofMediaId], ['EVIDENCE']);
    }
    const done = await this.prisma.delivery.updateMany({
      where: { id, status: d.status },
      data: {
        status: dto.status,
        proofMediaId: dto.status === 'DELIVERED' ? dto.proofMediaId : undefined,
        deliveredAt: dto.status === 'DELIVERED' ? new Date() : undefined,
        partnerOrgId: dto.partnerOrgId,
      },
    });
    if (done.count !== 1) throw ApiError.conflict(ErrorCode.CONFLICT, 'Livraison modifiée entre-temps');
    await this.prisma.outboxEvent.create({
      data: {
        aggregateType: 'booking',
        aggregateId: d.bookingId,
        type: `delivery.${dto.status.toLowerCase()}`,
        payload: { deliveryId: id, direction: d.direction },
      },
    });
    await this.audit.log(
      {
        event: `delivery.${dto.status.toLowerCase()}`,
        actorUserId: auth.userId,
        resourceType: 'delivery',
        resourceId: id,
      },
      meta,
    );
    return json(await this.prisma.delivery.findUniqueOrThrow({ where: { id } }));
  }

  /** Réception confirmée par la partie qui reçoit (le locataire à l'aller, le propriétaire au retour). */
  async confirmReceipt(auth: AuthContext, id: string) {
    const d = await this.prisma.delivery.findUnique({ where: { id } });
    if (!d) throw ApiError.notFound('Livraison introuvable');
    const { role } = await this.bookings.loadParty(auth, d.bookingId);
    if ((d.direction === 'outbound') !== (role === 'renter'))
      throw ApiError.forbidden(ErrorCode.FORBIDDEN, 'La réception est confirmée par la partie qui reçoit');
    const done = await this.prisma.delivery.updateMany({
      where: { id, status: 'DELIVERED' },
      data: { status: 'RECEIVED', receivedConfirmedAt: new Date() },
    });
    if (done.count !== 1)
      throw ApiError.conflict(ErrorCode.INVALID_TRANSITION, 'Livraison pas encore déclarée remise');
    return json(await this.prisma.delivery.findUniqueOrThrow({ where: { id } }));
  }
}
