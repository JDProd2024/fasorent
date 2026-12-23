import { randomInt } from 'node:crypto';
import { Injectable, Logger } from '@nestjs/common';
import {
  AvailabilityRule,
  Booking,
  BookingMode,
  CancellationReason,
  CancelledBy,
  DeliveryZone,
  Listing,
  PaymentMethod,
  PricingRule,
  Prisma,
  SeasonalPrice,
} from '@prisma/client';
import {
  BOOKING_TRANSITIONS,
  BookingAction,
  BookingActor,
  BookingStatus,
  CancellationRules,
  DEFAULT_RENTER_KYC_THRESHOLD,
  ErrorCode,
  FLAG_REGULATED_CATEGORIES,
  OrgCapability,
  Permission,
  SETTING_RENTER_KYC_THRESHOLD,
} from '@fasorent/types';
import { ApiError } from '../common/api-error';
import { IdempotencyService } from '../common/idempotency.service';
import { RequestMeta } from '../common/request-context';
import { AuditService } from '../audit/audit.service';
import { emitEvent } from '../audit/outbox';
import { AuthContext } from '../auth/decorators';
import { CategoriesService } from '../categories/categories.service';
import { commissionAmount, resolveCommissionRule } from '../finance/commission';
import { OrganizationsService } from '../organizations/organizations.service';
import { PrismaService } from '../prisma/prisma.service';
import { RbacService } from '../rbac/rbac.service';
import { BookingsQuery, CancelBookingDto, CreateBookingDto, ExtensionDto, QuoteDto } from './dto';
import { computePrice, PriceLine, Unit, UNIT_MINUTES } from './pricing';

type Tx = Prisma.TransactionClient;
type FullListing = Listing & {
  availabilityRules: AvailabilityRule[];
  pricingRules: PricingRule[];
  seasonalPrices: SeasonalPrice[];
};

const MAX_PERIOD_MS = 366 * 86_400_000;
const MODE_RANK: Record<BookingMode, number> = { INSTANT: 0, REQUEST: 1, VERIFIED: 2 };
const REF_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';

export interface Prepared {
  renterUserId: string;
  owner: { userId: string; organizationId: string | null };
  startsAt: Date;
  endsAt: Date;
  mode: BookingMode;
  paymentMethod: PaymentMethod;
  countryCode: string;
  currency: string;
  delays: { holdMinutes: number; acceptHours: number; paymentHours: number };
  preparationMinutes: number;
  items: {
    listing: FullListing;
    quantity: number;
    lines: PriceLine[];
    lineAmount: bigint;
    unitPrice: bigint;
    deposit: bigint;
  }[];
  subtotal: bigint;
  delivery: {
    mode: 'PICKUP' | 'OWNER' | 'PARTNER';
    zone: DeliveryZone | null;
    fee: bigint;
    address?: string;
    withReturn: boolean;
  };
  serviceFee: { amount: bigint; ruleId: string | null };
  ownerCommission: { amount: bigint; ruleId: string | null };
  tax: bigint;
  total: bigint;
  deposit: bigint;
  policyVersionId: string | null;
  regulated: boolean;
  requiresIdentity: boolean;
}

/**
 * Réservations (§5, A-03, A-04, A-09, A-10). Le prix est toujours recalculé par le serveur ;
 * l'occupation des unités passe par asset_occupancies, dont la contrainte d'exclusion garantit
 * qu'aucune unité n'est réservée deux fois, même sous accès concurrent (REC-006).
 */
@Injectable()
export class BookingsService {
  private readonly logger = new Logger(BookingsService.name);
  private readonly confirmedHooks: ((tx: Tx, booking: Booking) => Promise<void>)[] = [];
  private readonly cancelledHooks: ((bookingId: string) => Promise<void>)[] = [];

  constructor(
    private readonly prisma: PrismaService,
    private readonly categories: CategoriesService,
    private readonly orgs: OrganizationsService,
    private readonly rbac: RbacService,
    private readonly audit: AuditService,
    private readonly idem: IdempotencyService,
  ) {}

  // ───────────────────────────── Devis ─────────────────────────────

  async quote(auth: AuthContext, dto: QuoteDto) {
    const p = await this.prepare(auth.userId, dto);
    return {
      startsAt: p.startsAt,
      endsAt: p.endsAt,
      mode: p.mode,
      paymentMethod: p.paymentMethod,
      currency: p.currency,
      requiresIdentity: p.requiresIdentity,
      breakdown: breakdown(p),
    };
  }

  async prepare(renterUserId: string, dto: QuoteDto): Promise<Prepared> {
    const startsAt = new Date(dto.startsAt);
    const endsAt = new Date(dto.endsAt);
    if (endsAt <= startsAt) throw unprocessable(ErrorCode.VALIDATION_FAILED, 'La fin doit suivre le début');
    if (startsAt.getTime() < Date.now() - 60_000)
      throw unprocessable(ErrorCode.VALIDATION_FAILED, 'Le début est déjà passé');
    if (endsAt.getTime() - startsAt.getTime() > MAX_PERIOD_MS)
      throw unprocessable(ErrorCode.DURATION_OUT_OF_RANGE, 'Location d’un an au plus');
    const ids = dto.items.map((i) => i.listingId);
    if (new Set(ids).size !== ids.length)
      throw unprocessable(ErrorCode.VALIDATION_FAILED, 'Une annonce apparaît deux fois');

    const listings = await this.prisma.listing.findMany({
      where: { id: { in: ids }, deletedAt: null, status: 'PUBLISHED' },
      include: {
        availabilityRules: true,
        pricingRules: { where: { isActive: true } },
        seasonalPrices: true,
      },
    });
    if (listings.length !== ids.length)
      throw unprocessable(ErrorCode.LISTING_UNAVAILABLE, 'Annonce introuvable ou non publiée');
    const byId = new Map(listings.map((l) => [l.id, l]));
    const first = byId.get(ids[0]!)!;
    if (
      listings.some((l) => l.ownerUserId !== first.ownerUserId || l.organizationId !== first.organizationId)
    )
      throw unprocessable(
        ErrorCode.VALIDATION_FAILED,
        'Une réservation ne porte que sur un même propriétaire (A-04)',
      );
    if (listings.some((l) => l.currency !== first.currency))
      throw unprocessable(ErrorCode.VALIDATION_FAILED, 'Devises différentes dans une même réservation');
    if (
      first.ownerUserId === renterUserId ||
      (first.organizationId && (await this.isMember(renterUserId, first.organizationId)))
    )
      throw unprocessable(ErrorCode.SELF_BOOKING, 'Vous ne pouvez pas louer vos propres annonces');

    const all = await this.categories.all();
    const regulatedOpen = (
      await this.prisma.featureFlag.findUnique({ where: { key: FLAG_REGULATED_CATEGORIES } })
    )?.enabled;
    let regulated = false;
    for (const l of listings) {
      if (!this.categories.isActive(all, l.categoryId))
        throw unprocessable(ErrorCode.LISTING_UNAVAILABLE, 'Catégorie désactivée');
      const reg = this.categories.regulation(all, l.categoryId);
      if (reg === 'FORBIDDEN' || (reg !== 'NONE' && !regulatedOpen))
        throw unprocessable(ErrorCode.LISTING_UNAVAILABLE, 'Catégorie fermée à la location');
      if (reg !== 'NONE') regulated = true;
    }
    const cat = all.get(first.categoryId)!;
    const minutes = (endsAt.getTime() - startsAt.getTime()) / 60_000;
    const paymentMethod = dto.paymentMethod ?? 'PLATFORM';
    if (paymentMethod === 'DIRECT' && !listings.every((l) => all.get(l.categoryId)?.allowDirectPayment))
      throw unprocessable(
        ErrorCode.PAYMENT_NOT_ALLOWED,
        'Paiement direct non autorisé dans cette catégorie (A-16)',
      );

    let mode: BookingMode = 'INSTANT';
    const items: Prepared['items'] = [];
    for (const it of dto.items) {
      const l = byId.get(it.listingId)!;
      const quantity = it.quantity ?? 1;
      if (
        (l.minDurationMinutes && minutes < l.minDurationMinutes) ||
        (l.maxDurationMinutes && minutes > l.maxDurationMinutes)
      )
        throw unprocessable(ErrorCode.DURATION_OUT_OF_RANGE, `Durée hors des limites de « ${l.title} »`, {
          listingId: l.id,
          minDurationMinutes: l.minDurationMinutes,
          maxDurationMinutes: l.maxDurationMinutes,
        });
      if (!withinRules(l.availabilityRules, startsAt) || !withinRules(l.availabilityRules, endsAt))
        throw unprocessable(
          ErrorCode.OUTSIDE_AVAILABILITY,
          `Début et fin doivent tomber dans les plages d’ouverture de « ${l.title} »`,
          {
            listingId: l.id,
          },
        );
      const units = await this.prisma.asset.count({ where: { listingId: l.id, status: { not: 'RETIRED' } } });
      if (quantity > units)
        throw ApiError.conflict(ErrorCode.NOT_AVAILABLE, `Seulement ${units} unité(s) pour « ${l.title} »`, {
          listingId: l.id,
          units,
        });
      if (MODE_RANK[l.bookingMode] > MODE_RANK[mode]) mode = l.bookingMode;
      const price = computePrice({
        startsAt,
        endsAt,
        quantity,
        granularity: all.get(l.categoryId)!.timeGranularity,
        base: { amount: l.basePriceAmount, unit: l.basePriceUnit as Unit },
        seasonal: l.seasonalPrices.map((s) => ({ ...s, unit: s.unit as Unit })),
        rules: l.pricingRules.map((r) => ({ ...r, unit: r.unit as Unit })),
      });
      items.push({
        listing: l,
        quantity,
        lines: price.lines,
        lineAmount: price.subtotal,
        unitPrice: l.basePriceAmount,
        deposit: l.depositAmount * BigInt(quantity),
      });
    }
    const subtotal = items.reduce((s, i) => s + i.lineAmount, 0n);

    // Livraison (§7.3)
    const dmode = dto.delivery?.mode ?? 'PICKUP';
    let zone: DeliveryZone | null = null;
    if (dmode === 'PICKUP' && !listings.every((l) => l.pickupEnabled))
      throw unprocessable(
        ErrorCode.DELIVERY_UNAVAILABLE,
        'Retrait sur place non proposé : choisissez une livraison',
      );
    if (dmode !== 'PICKUP') {
      const enabled =
        dmode === 'OWNER'
          ? listings.every((l) => l.ownerDeliveryEnabled)
          : listings.every((l) => l.partnerDeliveryEnabled);
      if (!enabled)
        throw unprocessable(ErrorCode.DELIVERY_UNAVAILABLE, 'Ce mode de livraison n’est pas proposé');
      if (!dto.delivery?.zoneId || !dto.delivery.address)
        throw unprocessable(ErrorCode.DELIVERY_UNAVAILABLE, 'Zone et adresse de livraison obligatoires');
      zone = await this.prisma.deliveryZone.findFirst({
        where: {
          id: dto.delivery.zoneId,
          isActive: true,
          ...(first.organizationId
            ? { organizationId: first.organizationId }
            : { ownerUserId: first.ownerUserId }),
        },
      });
      if (!zone) throw unprocessable(ErrorCode.DELIVERY_UNAVAILABLE, 'Zone de livraison introuvable');
    }
    const withReturn = dmode !== 'PICKUP' && !!dto.delivery?.withReturn;
    const deliveryFee = zone ? zone.feeAmount * (withReturn ? 2n : 1n) : 0n;

    // Commissions (§6.4, A-15) : frais de service ajoutés au total, commission propriétaire retenue.
    const chain = this.categories
      .chain(all, first.categoryId)
      .map((c) => c.id)
      .reverse();
    const ownerType = first.organizationId ? 'PROFESSIONAL' : 'INDIVIDUAL';
    const now = new Date();
    const [renterRule, ownerRule] = await Promise.all([
      resolveCommissionRule(this.prisma, first.countryCode, chain, 'RENTER', ownerType, now),
      resolveCommissionRule(this.prisma, first.countryCode, chain, 'OWNER', ownerType, now),
    ]);
    const serviceFee = paymentMethod === 'PLATFORM' ? commissionAmount(renterRule, subtotal) : 0n;
    const ownerCommission = commissionAmount(ownerRule, subtotal);
    const tax = 0n; // A-18 : moteur de taxes désactivé jusqu'à l'avis fiscal
    const total = subtotal + deliveryFee + serviceFee + tax;
    const deposit = items.reduce((s, i) => s + i.deposit, 0n);

    const policyId =
      first.cancellationPolicyId ??
      (await this.prisma.cancellationPolicy.findUnique({ where: { key: 'moderate' } }))?.id;
    const policyVersion = policyId
      ? await this.prisma.cancellationPolicyVersion.findFirst({
          where: { policyId, effectiveFrom: { lte: now } },
          orderBy: { version: 'desc' },
        })
      : null;

    const threshold = await this.renterKycThreshold(first.countryCode);
    return {
      renterUserId,
      owner: { userId: first.ownerUserId, organizationId: first.organizationId },
      startsAt,
      endsAt,
      mode,
      paymentMethod,
      countryCode: first.countryCode,
      currency: first.currency,
      delays: { holdMinutes: cat.holdMinutes, acceptHours: cat.acceptHours, paymentHours: cat.paymentHours },
      preparationMinutes: Math.max(...listings.map((l) => l.preparationMinutes)),
      items,
      subtotal,
      delivery: { mode: dmode, zone, fee: deliveryFee, address: dto.delivery?.address, withReturn },
      serviceFee: {
        amount: serviceFee,
        ruleId: paymentMethod === 'PLATFORM' ? (renterRule?.id ?? null) : null,
      },
      ownerCommission: { amount: ownerCommission, ruleId: ownerRule?.id ?? null },
      tax,
      total,
      deposit,
      policyVersionId: policyVersion?.id ?? null,
      regulated,
      requiresIdentity: mode === 'VERIFIED' || regulated || total >= threshold,
    };
  }

  // ───────────────────────────── Création ─────────────────────────────

  async create(auth: AuthContext, dto: CreateBookingDto, idemKey: string | undefined, meta: RequestMeta) {
    return this.idem.run(idemKey, auth.userId, 'POST /bookings', dto, async () => {
      for (let attempt = 1; ; attempt++) {
        try {
          return await this.createOnce(auth, dto, meta);
        } catch (e) {
          // Course perdue sur une unité (contrainte d'exclusion) ou référence déjà prise : on recommence.
          const retry = isOverlap(e) || isUnique(e, 'reference');
          if (retry && attempt < 4) continue;
          if (isOverlap(e))
            throw ApiError.conflict(ErrorCode.NOT_AVAILABLE, 'Plus assez d’unités libres sur cette période');
          throw e;
        }
      }
    });
  }

  private async createOnce(auth: AuthContext, dto: CreateBookingDto, meta: RequestMeta) {
    const p = await this.prepare(auth.userId, dto);
    if (p.requiresIdentity && !(await this.identityVerified(auth.userId)))
      throw ApiError.forbidden(
        ErrorCode.IDENTITY_REQUIRED,
        'Vérifiez votre identité pour cette réservation (A-21)',
        {
          reason:
            p.mode === 'VERIFIED' ? 'verified_mode' : p.regulated ? 'regulated_category' : 'amount_threshold',
        },
      );
    const now = new Date();
    let status: BookingStatus;
    let holdUntil: Date | null;
    let acceptDeadline: Date | null = null;
    let paymentDeadline: Date | null = null;
    if (p.mode !== 'INSTANT') {
      status = 'PENDING_OWNER';
      acceptDeadline = new Date(
        Math.min(now.getTime() + p.delays.acceptHours * 3600_000, p.startsAt.getTime()),
      );
      holdUntil = acceptDeadline;
    } else if (p.paymentMethod === 'PLATFORM') {
      status = 'AWAITING_PAYMENT';
      paymentDeadline = new Date(now.getTime() + p.delays.holdMinutes * 60_000);
      holdUntil = paymentDeadline;
    } else {
      status = 'CONFIRMED';
      holdUntil = null;
    }
    const occEnd = new Date(p.endsAt.getTime() + p.preparationMinutes * 60_000);

    const id = await this.prisma.$transaction(async (tx) => {
      await this.releaseExpiredHolds(tx);
      const booking = await tx.booking.create({
        data: {
          reference: reference(),
          renterUserId: auth.userId,
          ownerUserId: p.owner.userId,
          organizationId: p.owner.organizationId,
          status,
          mode: p.mode,
          paymentMethod: p.paymentMethod,
          countryCode: p.countryCode,
          currency: p.currency,
          startsAt: p.startsAt,
          endsAt: p.endsAt,
          subtotalAmount: p.subtotal,
          deliveryAmount: p.delivery.fee,
          renterServiceFeeAmount: p.serviceFee.amount,
          taxAmount: p.tax,
          totalAmount: p.total,
          depositAmount: p.deposit,
          priceBreakdown: breakdown(p) as unknown as Prisma.InputJsonValue,
          cancellationPolicyVersionId: p.policyVersionId,
          holdExpiresAt: holdUntil,
          acceptDeadline,
          paymentDeadline,
          confirmedAt: status === 'CONFIRMED' ? now : null,
          renterMessage: dto.message,
        },
      });
      for (const it of p.items) {
        const item = await tx.bookingItem.create({
          data: {
            bookingId: booking.id,
            listingId: it.listing.id,
            quantity: it.quantity,
            unitPriceAmount: it.unitPrice,
            priceUnit: it.listing.basePriceUnit,
            lineAmount: it.lineAmount,
            depositAmount: it.deposit,
          },
        });
        const free = await this.freeAssets(tx, it.listing.id, p.startsAt, occEnd, it.quantity);
        if (free.length < it.quantity)
          throw ApiError.conflict(
            ErrorCode.NOT_AVAILABLE,
            `Plus assez d’unités libres pour « ${it.listing.title} »`,
            {
              listingId: it.listing.id,
              free: free.length,
            },
          );
        await tx.assetOccupancy.createMany({
          data: free.map((assetId) => ({
            assetId,
            startsAt: p.startsAt,
            endsAt: occEnd,
            source: holdUntil ? ('HOLD' as const) : ('BOOKING' as const),
            bookingItemId: item.id,
            expiresAt: holdUntil,
          })),
        });
      }
      if (p.delivery.mode !== 'PICKUP') {
        const directions = p.delivery.withReturn ? ['outbound', 'return'] : ['outbound'];
        for (const direction of directions)
          await tx.delivery.create({
            data: {
              bookingId: booking.id,
              direction,
              mode: p.delivery.mode,
              zoneId: p.delivery.zone!.id,
              address: p.delivery.address,
              feeAmount: p.delivery.zone!.feeAmount,
              currency: p.currency,
              scheduledAt: direction === 'outbound' ? p.startsAt : p.endsAt,
            },
          });
      }
      await tx.bookingEvent.create({
        data: { bookingId: booking.id, toStatus: status, actorType: 'USER', actorUserId: auth.userId },
      });
      await emitEvent(tx, {
        aggregateType: 'booking',
        aggregateId: booking.id,
        type: 'booking.created',
        payload: { status, renterUserId: auth.userId, ownerUserId: p.owner.userId },
      });
      if (status === 'CONFIRMED') await this.onConfirmed(tx, booking);
      await this.audit.log(
        {
          event: 'booking.created',
          actorUserId: auth.userId,
          resourceType: 'booking',
          resourceId: booking.id,
        },
        meta,
        tx,
      );
      return booking.id;
    });
    return this.view(auth, id);
  }

  // ───────────────────────────── Consultation ─────────────────────────────

  async list(auth: AuthContext, q: BookingsQuery) {
    let where: Prisma.BookingWhereInput;
    if (q.organizationId) {
      const scope = await this.orgs.access(auth, q.organizationId, OrgCapability.MANAGE_BOOKINGS);
      where = scope.agencyId
        ? {
            organizationId: q.organizationId,
            bookingItems: { every: { listing: { agencyId: scope.agencyId } } },
          }
        : { organizationId: q.organizationId };
    } else
      where =
        q.as === 'owner' ? { ownerUserId: auth.userId, organizationId: null } : { renterUserId: auth.userId };
    if (q.status) where.status = q.status;
    const rows = await this.prisma.booking.findMany({
      where,
      include: { bookingItems: { include: { listing: { select: { id: true, title: true } } } } },
      orderBy: { id: 'desc' },
      take: 51,
      ...(q.cursor ? { cursor: { id: q.cursor }, skip: 1 } : {}),
    });
    const more = rows.length > 50;
    return {
      items: rows.slice(0, 50).map((b) => summary(b)),
      nextCursor: more ? rows[49]!.id : null,
    };
  }

  async view(auth: AuthContext, id: string) {
    const b = await this.loadParty(auth, id);
    return this.render(b.booking, b.role);
  }

  async render(booking: Booking, role: 'renter' | 'owner' | 'admin') {
    const full = await this.prisma.booking.findUniqueOrThrow({
      where: { id: booking.id },
      include: {
        bookingItems: { include: { listing: { select: { id: true, title: true, city: true } } } },
        bookingEvents: { orderBy: { createdAt: 'asc' } },
        bookingExtensions: { orderBy: { createdAt: 'asc' } },
        cancellation: true,
        deliveries: true,
        handovers: {
          select: { id: true, kind: true, occurredAt: true, renterValidatedAt: true, ownerValidatedAt: true },
        },
        renter: { select: { id: true, phone: true, userProfile: { select: { displayName: true } } } },
        owner: { select: { id: true, phone: true, userProfile: { select: { displayName: true } } } },
        cancellationPolicyVersion: { include: { policy: { select: { key: true, name: true } } } },
      },
    });
    // A-23 : les numéros ne sont visibles qu'une fois la réservation confirmée.
    const reveal = ['CONFIRMED', 'ACTIVE', 'OVERDUE', 'COMPLETED', 'DISPUTED'].includes(full.status);
    const party = (u: typeof full.renter) => ({
      id: u.id,
      displayName: u.userProfile?.displayName ?? null,
      phone: reveal || role === 'admin' ? u.phone : null,
    });
    const { renter, owner, cancellationPolicyVersion: pv, ...rest } = full;
    return json({
      ...rest,
      viewerRole: role,
      renter: party(renter),
      owner: party(owner),
      cancellationPolicy: pv
        ? { key: pv.policy.key, name: pv.policy.name, version: pv.version, rules: pv.rules }
        : null,
    });
  }

  /** Charge une réservation pour l'une de ses parties (404 pour tout autre compte). */
  async loadParty(auth: AuthContext, id: string): Promise<{ booking: Booking; role: 'renter' | 'owner' }> {
    const booking = await this.prisma.booking.findUnique({ where: { id } });
    if (booking) {
      if (booking.renterUserId === auth.userId) return { booking, role: 'renter' };
      if (booking.ownerUserId === auth.userId && !booking.organizationId) return { booking, role: 'owner' };
      if (
        booking.organizationId &&
        (await this.canManageOrg(auth.userId, booking.organizationId, booking.id))
      )
        return { booking, role: 'owner' };
    }
    throw ApiError.notFound('Réservation introuvable');
  }

  // ───────────────────────────── Transitions ─────────────────────────────

  async accept(auth: AuthContext, id: string, meta: RequestMeta) {
    const { booking } = await this.asRole(auth, id, 'owner');
    const now = new Date();
    if (booking.paymentMethod === 'DIRECT') {
      await this.move(booking, 'accept', 'owner', auth.userId, 'CONFIRMED', { confirmedAt: now }, (tx, b) =>
        this.onConfirmed(tx, b),
      );
    } else {
      const paymentDeadline = new Date(now.getTime() + (await this.delays(booking)).paymentHours * 3600_000);
      await this.move(
        booking,
        'accept',
        'owner',
        auth.userId,
        'AWAITING_PAYMENT',
        { paymentDeadline, holdExpiresAt: paymentDeadline },
        (tx) =>
          tx.assetOccupancy.updateMany({
            where: { bookingItem: { bookingId: id }, releasedAt: null },
            data: { expiresAt: paymentDeadline },
          }),
      );
    }
    await this.audit.log(
      { event: 'booking.accepted', actorUserId: auth.userId, resourceType: 'booking', resourceId: id },
      meta,
    );
    return this.view(auth, id);
  }

  async reject(auth: AuthContext, id: string, reason: string | undefined, meta: RequestMeta) {
    const { booking } = await this.asRole(auth, id, 'owner');
    await this.move(
      booking,
      'reject',
      'owner',
      auth.userId,
      'REJECTED',
      {},
      (tx) => this.release(tx, id),
      reason,
    );
    await this.audit.log(
      { event: 'booking.rejected', actorUserId: auth.userId, resourceType: 'booking', resourceId: id },
      meta,
    );
    return this.view(auth, id);
  }

  /** Paiement confirmé côté serveur (lot 4 : webhook ou vérification ; jamais le navigateur). */
  async markPaid(tx: Tx, bookingId: string): Promise<void> {
    const booking = await tx.booking.findUniqueOrThrow({ where: { id: bookingId } });
    if (booking.status !== 'AWAITING_PAYMENT') return;
    await this.moveIn(tx, booking, 'pay', 'system', null, 'CONFIRMED', {
      confirmedAt: new Date(),
      holdExpiresAt: null,
    });
    await this.onConfirmed(tx, booking);
  }

  async cancel(auth: AuthContext, id: string, dto: CancelBookingDto, meta: RequestMeta, admin = false) {
    const { booking, role } = admin
      ? { booking: await this.prisma.booking.findUniqueOrThrow({ where: { id } }), role: 'admin' as const }
      : await this.loadParty(auth, id);
    const now = new Date();
    const paid = booking.status === 'CONFIRMED';
    let refund = 0n;
    let fee = 0n;
    if (paid) {
      const collected = booking.totalAmount;
      if (role === 'renter') {
        const pv = booking.cancellationPolicyVersionId
          ? await this.prisma.cancellationPolicyVersion.findUnique({
              where: { id: booking.cancellationPolicyVersionId },
            })
          : null;
        refund = renterRefund(booking, (pv?.rules ?? null) as CancellationRules | null, now);
      } else refund = collected; // annulation par le propriétaire ou l'administration : remboursement intégral
      fee = collected - refund;
    }
    const cancelledBy: CancelledBy = role === 'renter' ? 'RENTER' : role === 'owner' ? 'OWNER' : 'ADMIN';
    const reason: CancellationReason =
      dto.reason ?? (role === 'renter' ? 'RENTER_REQUEST' : role === 'owner' ? 'OWNER_REQUEST' : 'OTHER');
    await this.move(
      booking,
      'cancel',
      role,
      auth.userId,
      'CANCELLED',
      { cancelledAt: now },
      async (tx) => {
        await this.release(tx, id);
        await tx.cancellation.create({
          data: {
            bookingId: id,
            cancelledBy,
            actorUserId: auth.userId,
            reason,
            details: dto.details,
            policyVersionId: booking.cancellationPolicyVersionId,
            refundAmount: refund,
            feeAmount: fee,
          },
        });
        await tx.delivery.updateMany({
          where: { bookingId: id, status: { in: ['PLANNED', 'IN_TRANSIT'] } },
          data: { status: 'CANCELLED' },
        });
        await emitEvent(tx, {
          aggregateType: 'booking',
          aggregateId: id,
          type: 'booking.refund_due',
          payload: { refundAmount: Number(refund), paymentMethod: booking.paymentMethod, paid },
        });
      },
      dto.details,
    );
    for (const hook of this.cancelledHooks)
      await hook(id).catch((e: Error) =>
        this.logger.error(`Remboursement après annulation de ${id} : ${e.message}`),
      );
    await this.audit.log(
      {
        event: 'booking.cancelled',
        actorUserId: auth.userId,
        resourceType: 'booking',
        resourceId: id,
        metadata: { refund: Number(refund), role },
      },
      meta,
    );
    return admin ? this.render(booking, 'admin') : this.view(auth, id);
  }

  // ───────────────────────────── Prolongation ─────────────────────────────

  async requestExtension(auth: AuthContext, id: string, dto: ExtensionDto) {
    const { booking } = await this.asRole(auth, id, 'renter');
    if (!['CONFIRMED', 'ACTIVE'].includes(booking.status))
      throw ApiError.conflict(
        ErrorCode.INVALID_TRANSITION,
        'Prolongation possible sur une réservation confirmée ou en cours',
      );
    const newEndsAt = new Date(dto.newEndsAt);
    if (newEndsAt <= booking.endsAt)
      throw unprocessable(ErrorCode.VALIDATION_FAILED, 'La nouvelle fin doit suivre la fin actuelle');
    if (newEndsAt.getTime() - booking.startsAt.getTime() > MAX_PERIOD_MS)
      throw unprocessable(ErrorCode.DURATION_OUT_OF_RANGE, 'Location d’un an au plus');
    if (await this.prisma.bookingExtension.count({ where: { bookingId: id, status: 'REQUESTED' } }))
      throw ApiError.conflict(ErrorCode.CONFLICT, 'Une demande de prolongation est déjà en attente');
    const extra = await this.extensionAmount(booking, newEndsAt);
    // Vérification immédiate : une prolongation en conflit est refusée dès la demande (EX-25).
    await this.assertExtendable(booking, newEndsAt);
    const ext = await this.prisma.bookingExtension.create({
      data: { bookingId: id, newEndsAt, extraAmount: extra, requestedById: auth.userId },
    });
    return json(ext);
  }

  async decideExtension(auth: AuthContext, id: string, extId: string, accept: boolean, meta: RequestMeta) {
    const { booking } = await this.asRole(auth, id, 'owner');
    const ext = await this.prisma.bookingExtension.findFirst({
      where: { id: extId, bookingId: id, status: 'REQUESTED' },
    });
    if (!ext) throw ApiError.notFound('Demande de prolongation introuvable');
    if (!accept) {
      await this.prisma.bookingExtension.update({
        where: { id: extId },
        data: { status: 'REJECTED', decidedAt: new Date() },
      });
      return this.view(auth, id);
    }
    const extra = await this.extensionAmount(booking, ext.newEndsAt);
    const fee =
      booking.paymentMethod === 'PLATFORM' && booking.subtotalAmount > 0n
        ? (extra * booking.renterServiceFeeAmount) / booking.subtotalAmount
        : 0n;
    const prep = await this.preparation(booking);
    try {
      await this.prisma.$transaction(async (tx) => {
        await tx.assetOccupancy.updateMany({
          where: { bookingItem: { bookingId: id }, releasedAt: null },
          data: { endsAt: new Date(ext.newEndsAt.getTime() + prep * 60_000) },
        });
        const done = await tx.booking.updateMany({
          where: { id, version: booking.version, status: { in: ['CONFIRMED', 'ACTIVE'] } },
          data: {
            endsAt: ext.newEndsAt,
            subtotalAmount: { increment: extra },
            renterServiceFeeAmount: { increment: fee },
            totalAmount: { increment: extra + fee },
            version: { increment: 1 },
          },
        });
        if (done.count !== 1) throw ApiError.conflict(ErrorCode.CONFLICT, 'Réservation modifiée entre-temps');
        await tx.bookingExtension.update({
          where: { id: extId },
          data: {
            status: booking.paymentMethod === 'DIRECT' ? 'PAID' : 'ACCEPTED',
            extraAmount: extra + fee,
            decidedAt: new Date(),
          },
        });
        await emitEvent(tx, {
          aggregateType: 'booking',
          aggregateId: id,
          type: 'booking.extended',
          payload: { newEndsAt: ext.newEndsAt.toISOString(), extra: Number(extra + fee) },
        });
      });
    } catch (e) {
      if (isOverlap(e))
        throw ApiError.conflict(ErrorCode.NOT_AVAILABLE, 'Unité déjà réservée après la fin actuelle');
      throw e;
    }
    await this.audit.log(
      { event: 'booking.extended', actorUserId: auth.userId, resourceType: 'booking', resourceId: id },
      meta,
    );
    return this.view(auth, id);
  }

  // ───────────────────────────── Tâches de fond ─────────────────────────────

  /** Expire les réservations dont le délai d'acceptation ou de paiement est dépassé (A-09). */
  async expireDue(now = new Date()): Promise<number> {
    const due = await this.prisma.booking.findMany({
      where: {
        OR: [
          { status: 'PENDING_OWNER', acceptDeadline: { lt: now } },
          { status: 'AWAITING_PAYMENT', paymentDeadline: { lt: now } },
        ],
      },
      take: 500,
    });
    let n = 0;
    for (const b of due) {
      try {
        await this.move(
          b,
          'expire',
          'system',
          null,
          'EXPIRED',
          {},
          (tx) => this.release(tx, b.id),
          'Délai dépassé',
        );
        n++;
      } catch (e) {
        this.logger.warn(`Expiration de ${b.id} : ${(e as Error).message}`);
      }
    }
    await this.prisma.$transaction((tx) => this.releaseExpiredHolds(tx, now));
    return n;
  }

  /** Passe en retard les locations non restituées à l'heure (§5.3). */
  async markOverdue(now = new Date()): Promise<number> {
    const late = await this.prisma.booking.findMany({
      where: { status: 'ACTIVE', endsAt: { lt: now } },
      take: 500,
    });
    for (const b of late) await this.move(b, 'overdue', 'system', null, 'OVERDUE', {}).catch(() => undefined);
    return late.length;
  }

  // ───────────────────────────── Interne ─────────────────────────────

  /** Applique une transition de la table BOOKING_TRANSITIONS, avec verrou optimiste. */
  async move(
    booking: Booking,
    action: BookingAction,
    actor: BookingActor,
    actorUserId: string | null,
    to: BookingStatus,
    data: Prisma.BookingUncheckedUpdateManyInput,
    extra?: (tx: Tx, b: Booking) => Promise<unknown>,
    reason?: string,
  ): Promise<void> {
    await this.prisma.$transaction(async (tx) => {
      await this.moveIn(tx, booking, action, actor, actorUserId, to, data, reason);
      if (extra) await extra(tx, booking);
    });
  }

  async moveIn(
    tx: Tx,
    booking: Booking,
    action: BookingAction,
    actor: BookingActor,
    actorUserId: string | null,
    to: BookingStatus,
    data: Prisma.BookingUncheckedUpdateManyInput,
    reason?: string,
  ): Promise<void> {
    const t = BOOKING_TRANSITIONS[action];
    if (!t.actors.includes(actor) || !t.from.includes(booking.status as BookingStatus))
      throw ApiError.conflict(
        ErrorCode.INVALID_TRANSITION,
        `Action « ${action} » impossible depuis ${booking.status}`,
        {
          status: booking.status,
          action,
        },
      );
    const done = await tx.booking.updateMany({
      where: { id: booking.id, status: booking.status, version: booking.version },
      data: { ...data, status: to, version: { increment: 1 } },
    });
    if (done.count !== 1)
      throw ApiError.conflict(ErrorCode.CONFLICT, 'Réservation modifiée entre-temps, rechargez-la');
    await tx.bookingEvent.create({
      data: {
        bookingId: booking.id,
        fromStatus: booking.status,
        toStatus: to,
        actorType: actor === 'system' ? 'SYSTEM' : actor === 'admin' ? 'ADMIN' : 'USER',
        actorUserId,
        reason,
      },
    });
    await emitEvent(tx, {
      aggregateType: 'booking',
      aggregateId: booking.id,
      type: `booking.${to.toLowerCase()}`,
      payload: {
        from: booking.status,
        to,
        renterUserId: booking.renterUserId,
        ownerUserId: booking.ownerUserId,
      },
    });
  }

  /** Réservation ferme : blocages convertis en occupations, contrat et caution déclarée. */
  private async onConfirmed(tx: Tx, booking: Booking): Promise<void> {
    await tx.assetOccupancy.updateMany({
      where: { bookingItem: { bookingId: booking.id }, releasedAt: null },
      data: { source: 'BOOKING', expiresAt: null },
    });
    if (booking.depositAmount > 0n)
      await tx.deposit.upsert({
        where: { bookingId: booking.id },
        update: {},
        create: {
          bookingId: booking.id,
          mechanism: 'DECLARED_OFFLINE',
          amount: booking.depositAmount,
          currency: booking.currency,
        },
      });
    for (const hook of this.confirmedHooks) await hook(tx, booking);
  }

  /** Après une annulation validée (remboursement…), hors transaction : appels au prestataire. */
  onCancelled(hook: (bookingId: string) => Promise<void>): void {
    this.cancelledHooks.push(hook);
  }

  /** Abonnement à la confirmation (génération du contrat…), dans la même transaction. */
  onConfirm(hook: (tx: Tx, booking: Booking) => Promise<void>): void {
    this.confirmedHooks.push(hook);
  }

  async release(tx: Tx, bookingId: string): Promise<void> {
    await tx.assetOccupancy.updateMany({
      where: { bookingItem: { bookingId }, releasedAt: null },
      data: { releasedAt: new Date() },
    });
  }

  private async releaseExpiredHolds(tx: Tx, now = new Date()): Promise<void> {
    await tx.assetOccupancy.updateMany({
      where: { source: 'HOLD', releasedAt: null, expiresAt: { lt: now } },
      data: { releasedAt: now },
    });
  }

  /**
   * Unités libres sur la période. Les unités déjà prises par une transaction concurrente sont
   * sautées (SKIP LOCKED) ; la contrainte d'exclusion reste la garantie finale.
   */
  private async freeAssets(tx: Tx, listingId: string, from: Date, to: Date, n: number): Promise<string[]> {
    const rows = await tx.$queryRaw<{ id: string }[]>`
      SELECT a.id FROM assets a
      WHERE a."listingId" = ${listingId}::uuid AND a.status <> 'RETIRED'
        AND NOT EXISTS (
          SELECT 1 FROM asset_occupancies o
          WHERE o."assetId" = a.id AND o."releasedAt" IS NULL
            AND tstzrange(o."startsAt", o."endsAt", '[)') && tstzrange(${from}, ${to}, '[)'))
      ORDER BY a."inventoryNumber"
      LIMIT ${n}
      FOR UPDATE OF a SKIP LOCKED`;
    return rows.map((r) => r.id);
  }

  private async assertExtendable(booking: Booking, newEndsAt: Date): Promise<void> {
    const prep = await this.preparation(booking);
    const from = new Date(booking.endsAt.getTime() + prep * 60_000);
    const to = new Date(newEndsAt.getTime() + prep * 60_000);
    const clash = await this.prisma.$queryRaw<{ n: number }[]>`
      SELECT count(*)::int AS n FROM asset_occupancies o
      WHERE o."releasedAt" IS NULL
        AND o."assetId" IN (SELECT "assetId" FROM asset_occupancies x JOIN booking_items i ON i.id = x."bookingItemId"
                            WHERE i."bookingId" = ${booking.id}::uuid AND x."releasedAt" IS NULL)
        AND (o."bookingItemId" IS NULL OR o."bookingItemId" NOT IN (SELECT id FROM booking_items WHERE "bookingId" = ${booking.id}::uuid))
        AND tstzrange(o."startsAt", o."endsAt", '[)') && tstzrange(${from}, ${to}, '[)')`;
    if (clash[0]!.n > 0)
      throw ApiError.conflict(ErrorCode.NOT_AVAILABLE, 'Unité déjà réservée après la fin actuelle');
  }

  /** Supplément = prix de la période prolongée complète − prix déjà calculé (remises comprises). */
  private async extensionAmount(booking: Booking, newEndsAt: Date): Promise<bigint> {
    const items = await this.prisma.bookingItem.findMany({
      where: { bookingId: booking.id },
      include: {
        listing: {
          include: { pricingRules: { where: { isActive: true } }, seasonalPrices: true, category: true },
        },
      },
    });
    let total = 0n;
    for (const it of items) {
      const l = it.listing;
      const p = computePrice({
        startsAt: booking.startsAt,
        endsAt: newEndsAt,
        quantity: it.quantity,
        granularity: l.category.timeGranularity,
        base: { amount: l.basePriceAmount, unit: l.basePriceUnit as Unit },
        seasonal: l.seasonalPrices.map((s) => ({ ...s, unit: s.unit as Unit })),
        rules: l.pricingRules.map((r) => ({ ...r, unit: r.unit as Unit })),
      });
      total += p.subtotal;
    }
    return total > booking.subtotalAmount ? total - booking.subtotalAmount : 0n;
  }

  /** Pénalité de retard proposée (A-12) : tarif journalier × jours entamés, plafonnée. */
  async latePenalty(booking: Booking, returnedAt: Date, maxDays: number): Promise<bigint> {
    if (returnedAt <= booking.endsAt) return 0n;
    const days = Math.min(maxDays, Math.ceil((returnedAt.getTime() - booking.endsAt.getTime()) / 86_400_000));
    const items = await this.prisma.bookingItem.findMany({
      where: { bookingId: booking.id },
      include: { listing: true },
    });
    const daily = items.reduce(
      (s, i) =>
        s +
        (i.listing.basePriceAmount * 1440n * BigInt(i.quantity)) /
          BigInt(UNIT_MINUTES[i.listing.basePriceUnit as Unit]),
      0n,
    );
    return daily * BigInt(days);
  }

  async asRole(auth: AuthContext, id: string, role: 'renter' | 'owner') {
    const r = await this.loadParty(auth, id);
    if (r.role !== role)
      throw ApiError.forbidden(
        ErrorCode.FORBIDDEN,
        role === 'owner' ? 'Action réservée au propriétaire' : 'Action réservée au locataire',
      );
    return r;
  }

  private async preparation(booking: Booking): Promise<number> {
    const items = await this.prisma.bookingItem.findMany({
      where: { bookingId: booking.id },
      include: { listing: { select: { preparationMinutes: true } } },
    });
    return Math.max(0, ...items.map((i) => i.listing.preparationMinutes));
  }

  private async delays(booking: Booking) {
    const item = await this.prisma.bookingItem.findFirstOrThrow({
      where: { bookingId: booking.id },
      include: { listing: { include: { category: true } } },
    });
    return item.listing.category;
  }

  private async renterKycThreshold(countryCode: string): Promise<bigint> {
    const s = await this.prisma.systemSetting.findFirst({
      where: { key: SETTING_RENTER_KYC_THRESHOLD, OR: [{ countryCode }, { countryCode: null }] },
      orderBy: { countryCode: { sort: 'asc', nulls: 'last' } },
    });
    return BigInt(typeof s?.value === 'number' ? s.value : DEFAULT_RENTER_KYC_THRESHOLD);
  }

  async identityVerified(userId: string): Promise<boolean> {
    return (
      (await this.prisma.verification.count({ where: { userId, kind: 'IDENTITY', status: 'VERIFIED' } })) > 0
    );
  }

  private async isMember(userId: string, organizationId: string): Promise<boolean> {
    return (
      (await this.prisma.organizationMember.count({ where: { userId, organizationId, removedAt: null } })) > 0
    );
  }

  private async canManageOrg(userId: string, organizationId: string, bookingId?: string): Promise<boolean> {
    const m = await this.prisma.organizationMember.findFirst({
      where: { userId, organizationId, removedAt: null },
    });
    if (!m || !['OWNER', 'MANAGER', 'AGENT'].includes(m.role)) return false;
    if (!m.agencyId || !bookingId) return true;
    // Membre rattaché à une agence : seulement les réservations des annonces de son agence.
    const outside = await this.prisma.bookingItem.count({
      where: { bookingId, listing: { agencyId: { not: m.agencyId } } },
    });
    const unassigned = await this.prisma.bookingItem.count({
      where: { bookingId, listing: { agencyId: null } },
    });
    return outside + unassigned === 0;
  }

  async canReadAll(auth: AuthContext): Promise<boolean> {
    return (
      this.rbac.check(await this.rbac.access(auth.userId), Permission.BOOKINGS_READ_ALL, auth.mfa) ===
      'granted'
    );
  }
}

// ───────────────────────────── Fonctions pures ─────────────────────────────

export function renterRefund(
  b: Pick<Booking, 'startsAt' | 'subtotalAmount' | 'deliveryAmount' | 'renterServiceFeeAmount' | 'taxAmount'>,
  rules: CancellationRules | null,
  now: Date,
): bigint {
  const hours = (b.startsAt.getTime() - now.getTime()) / 3600_000;
  const tier = rules?.tiers
    .slice()
    .sort((a, c) => c.minHoursBefore - a.minHoursBefore)
    .find((t) => hours >= t.minHoursBefore);
  const bpsRefund = BigInt(tier?.refundBps ?? 0);
  const rental = (b.subtotalAmount * bpsRefund) / 10_000n;
  // La livraison non effectuée et la taxe suivent le remboursement intégral ; les frais de service selon la politique.
  return (
    rental + b.deliveryAmount + b.taxAmount + (rules?.serviceFeeRefundable ? b.renterServiceFeeAmount : 0n)
  );
}

function withinRules(rules: AvailabilityRule[], at: Date): boolean {
  if (!rules.length) return true;
  const weekday = ((at.getUTCDay() + 6) % 7) + 1; // 1 = lundi ; Ouagadougou = UTC
  const hhmm = at.toISOString().slice(11, 16);
  const day = at.toISOString().slice(0, 10);
  return rules.some(
    (r) =>
      r.weekdays.includes(weekday) &&
      r.startTime <= hhmm &&
      hhmm <= r.endTime &&
      (!r.validFrom || r.validFrom.toISOString().slice(0, 10) <= day) &&
      (!r.validTo || r.validTo.toISOString().slice(0, 10) >= day),
  );
}

function breakdown(p: Prepared) {
  return {
    items: p.items.map((i) => ({
      listingId: i.listing.id,
      title: i.listing.title,
      quantity: i.quantity,
      lines: i.lines,
      amount: i.lineAmount.toString(),
      deposit: i.deposit.toString(),
    })),
    subtotal: p.subtotal.toString(),
    delivery: { mode: p.delivery.mode, amount: p.delivery.fee.toString(), withReturn: p.delivery.withReturn },
    serviceFee: p.serviceFee.amount.toString(),
    tax: p.tax.toString(),
    total: p.total.toString(),
    deposit: p.deposit.toString(),
    ownerCommission: p.ownerCommission.amount.toString(),
    ownerNet: (p.subtotal + p.delivery.fee - p.ownerCommission.amount).toString(),
    commissionRules: { renter: p.serviceFee.ruleId, owner: p.ownerCommission.ruleId },
  };
}

function summary(
  b: Booking & { bookingItems: { quantity: number; listing: { id: string; title: string } }[] },
) {
  return json({
    id: b.id,
    reference: b.reference,
    status: b.status,
    startsAt: b.startsAt,
    endsAt: b.endsAt,
    totalAmount: b.totalAmount,
    currency: b.currency,
    items: b.bookingItems.map((i) => ({
      listingId: i.listing.id,
      title: i.listing.title,
      quantity: i.quantity,
    })),
  });
}

function reference(): string {
  let s = 'FR-';
  for (let i = 0; i < 8; i++) s += REF_ALPHABET[randomInt(REF_ALPHABET.length)];
  return s;
}

/** BigInt → nombre (montants < 2^53) pour la sérialisation JSON. */
export function json<T>(v: T): T {
  return JSON.parse(JSON.stringify(v, (_k, x: unknown) => (typeof x === 'bigint' ? Number(x) : x))) as T;
}

export function isOverlap(e: unknown): boolean {
  const msg = String((e as Error)?.message ?? '');
  return (
    msg.includes('asset_occupancies_no_overlap') ||
    msg.includes('23P01') ||
    (e as { meta?: { code?: string } })?.meta?.code === '23P01'
  );
}

function isUnique(e: unknown, field: string): boolean {
  return (
    e instanceof Prisma.PrismaClientKnownRequestError &&
    e.code === 'P2002' &&
    JSON.stringify(e.meta ?? {}).includes(field)
  );
}

function unprocessable(code: ErrorCode, message: string, details?: unknown) {
  return ApiError.unprocessable(code, message, details);
}
