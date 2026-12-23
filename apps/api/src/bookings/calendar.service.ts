import { Injectable } from '@nestjs/common';
import { ErrorCode, OrgCapability } from '@fasorent/types';
import { ApiError } from '../common/api-error';
import { RequestMeta } from '../common/request-context';
import { AuditService } from '../audit/audit.service';
import { AuthContext } from '../auth/decorators';
import { ListingsService } from '../listings/listings.service';
import { OrganizationsService } from '../organizations/organizations.service';
import { PrismaService } from '../prisma/prisma.service';
import { json } from './bookings.service';
import { AvailabilityRulesDto, DeliveryZoneDto, PricingRuleDto, SeasonalPriceDto } from './dto';

/** Calendrier (§4.2), tarifs (§4.3) et zones de livraison (§7.3) gérés par le propriétaire. */
@Injectable()
export class CalendarService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly listings: ListingsService,
    private readonly orgs: OrganizationsService,
    private readonly audit: AuditService,
  ) {}

  async rules(auth: AuthContext, listingId: string) {
    await this.listings.manageable(auth, listingId);
    return this.prisma.availabilityRule.findMany({ where: { listingId } });
  }

  async setRules(auth: AuthContext, listingId: string, dto: AvailabilityRulesDto, meta: RequestMeta) {
    await this.listings.manageable(auth, listingId);
    for (const r of dto.rules)
      if (r.endTime <= r.startTime)
        throw ApiError.unprocessable(ErrorCode.VALIDATION_FAILED, 'Plage horaire vide');
    await this.prisma.$transaction([
      this.prisma.availabilityRule.deleteMany({ where: { listingId } }),
      this.prisma.availabilityRule.createMany({
        data: dto.rules.map((r) => ({
          listingId,
          weekdays: [...new Set(r.weekdays)].sort(),
          startTime: r.startTime,
          endTime: r.endTime,
          validFrom: r.validFrom ? new Date(r.validFrom) : null,
          validTo: r.validTo ? new Date(r.validTo) : null,
        })),
      }),
    ]);
    await this.audit.log(
      {
        event: 'listing.availability_rules',
        actorUserId: auth.userId,
        resourceType: 'listing',
        resourceId: listingId,
      },
      meta,
    );
    return this.rules(auth, listingId);
  }

  async pricing(auth: AuthContext, listingId: string) {
    await this.listings.manageable(auth, listingId);
    const [rules, seasons] = await Promise.all([
      this.prisma.pricingRule.findMany({
        where: { listingId, isActive: true },
        orderBy: [{ kind: 'asc' }, { priority: 'desc' }],
      }),
      this.prisma.seasonalPrice.findMany({ where: { listingId }, orderBy: { startsOn: 'asc' } }),
    ]);
    return json({ rules, seasonalPrices: seasons });
  }

  async addPricingRule(auth: AuthContext, listingId: string, dto: PricingRuleDto, meta: RequestMeta) {
    await this.listings.manageable(auth, listingId);
    if (dto.kind === 'CUSTOM' ? dto.amount === undefined : dto.percentOffBps === undefined)
      throw ApiError.unprocessable(
        ErrorCode.VALIDATION_FAILED,
        dto.kind === 'CUSTOM'
          ? 'Montant obligatoire pour un tarif personnalisé'
          : 'Remise obligatoire pour une règle dégressive',
      );
    if (dto.validFrom && dto.validTo && dto.validTo <= dto.validFrom)
      throw ApiError.unprocessable(ErrorCode.VALIDATION_FAILED, 'Période de validité vide');
    const r = await this.prisma.pricingRule.create({
      data: {
        listingId,
        kind: dto.kind,
        unit: dto.unit,
        minDurationMinutes: dto.minDurationMinutes,
        amount: dto.kind === 'CUSTOM' && dto.amount !== undefined ? BigInt(dto.amount) : null,
        percentOffBps: dto.kind === 'CUSTOM' ? null : dto.percentOffBps,
        priority: dto.priority ?? 0,
        validFrom: dto.validFrom ? new Date(dto.validFrom) : null,
        validTo: dto.validTo ? new Date(dto.validTo) : null,
      },
    });
    await this.audit.log(
      {
        event: 'listing.pricing_rule.created',
        actorUserId: auth.userId,
        resourceType: 'listing',
        resourceId: listingId,
      },
      meta,
    );
    return json(r);
  }

  async removePricingRule(auth: AuthContext, listingId: string, ruleId: string): Promise<void> {
    await this.listings.manageable(auth, listingId);
    const done = await this.prisma.pricingRule.updateMany({
      where: { id: ruleId, listingId },
      data: { isActive: false },
    });
    if (!done.count) throw ApiError.notFound('Règle introuvable');
  }

  async addSeason(auth: AuthContext, listingId: string, dto: SeasonalPriceDto, meta: RequestMeta) {
    await this.listings.manageable(auth, listingId);
    if (dto.endsOn < dto.startsOn) throw ApiError.unprocessable(ErrorCode.VALIDATION_FAILED, 'Saison vide');
    const startsOn = new Date(dto.startsOn.slice(0, 10));
    const endsOn = new Date(dto.endsOn.slice(0, 10));
    const overlap = await this.prisma.seasonalPrice.count({
      where: { listingId, startsOn: { lte: endsOn }, endsOn: { gte: startsOn } },
    });
    if (overlap) throw ApiError.conflict(ErrorCode.CONFLICT, 'Cette saison chevauche une saison existante');
    const s = await this.prisma.seasonalPrice.create({
      data: { listingId, name: dto.name, startsOn, endsOn, unit: dto.unit, amount: BigInt(dto.amount) },
    });
    await this.audit.log(
      {
        event: 'listing.season.created',
        actorUserId: auth.userId,
        resourceType: 'listing',
        resourceId: listingId,
      },
      meta,
    );
    return json(s);
  }

  async removeSeason(auth: AuthContext, listingId: string, id: string): Promise<void> {
    await this.listings.manageable(auth, listingId);
    const done = await this.prisma.seasonalPrice.deleteMany({ where: { id, listingId } });
    if (!done.count) throw ApiError.notFound('Saison introuvable');
  }

  /** Unités libres par jour sur 92 jours au plus, pour le calendrier public d'une annonce publiée. */
  async availability(listingId: string, from: string, to: string) {
    const l = await this.prisma.listing.findFirst({
      where: { id: listingId, status: 'PUBLISHED', deletedAt: null },
    });
    if (!l) throw ApiError.notFound('Annonce introuvable');
    const start = new Date(from.slice(0, 10));
    const end = new Date(to.slice(0, 10));
    if (
      Number.isNaN(start.getTime()) ||
      Number.isNaN(end.getTime()) ||
      end < start ||
      end.getTime() - start.getTime() > 92 * 86_400_000
    )
      throw ApiError.unprocessable(
        ErrorCode.VALIDATION_FAILED,
        'Période de 92 jours au plus (from ≤ to, AAAA-MM-JJ)',
      );
    const rows = await this.prisma.$queryRaw<{ day: Date; free: number; total: number }[]>`
      SELECT d::date AS day,
        (SELECT count(*)::int FROM assets a WHERE a."listingId" = ${listingId}::uuid AND a.status <> 'RETIRED') AS total,
        (SELECT count(*)::int FROM assets a WHERE a."listingId" = ${listingId}::uuid AND a.status <> 'RETIRED'
          AND NOT EXISTS (SELECT 1 FROM asset_occupancies o WHERE o."assetId" = a.id AND o."releasedAt" IS NULL
            AND (o."expiresAt" IS NULL OR o."expiresAt" > now())
            AND tstzrange(o."startsAt", o."endsAt", '[)') && tstzrange(d, d + interval '1 day', '[)'))) AS free
      FROM generate_series(${start}::timestamptz, ${end}::timestamptz, interval '1 day') d`;
    return {
      listingId,
      days: rows.map((r) => ({
        date: r.day.toISOString().slice(0, 10),
        freeUnits: r.free,
        totalUnits: r.total,
      })),
    };
  }

  // ───────────────────────────── Zones de livraison ─────────────────────────────

  async zones(auth: AuthContext, organizationId?: string) {
    if (organizationId) await this.orgs.assertCapability(auth, organizationId, OrgCapability.MANAGE_LISTINGS);
    return json(
      await this.prisma.deliveryZone.findMany({
        where: organizationId ? { organizationId } : { ownerUserId: auth.userId },
        orderBy: { name: 'asc' },
      }),
    );
  }

  /** Zones actives proposées pour une annonce publiée (choix du locataire). */
  async listingZones(listingId: string) {
    const l = await this.prisma.listing.findFirst({
      where: { id: listingId, status: 'PUBLISHED', deletedAt: null },
    });
    if (!l) throw ApiError.notFound('Annonce introuvable');
    return json(
      await this.prisma.deliveryZone.findMany({
        where: {
          isActive: true,
          ...(l.organizationId ? { organizationId: l.organizationId } : { ownerUserId: l.ownerUserId }),
        },
        select: { id: true, name: true, city: true, feeAmount: true, currency: true, leadTimeHours: true },
      }),
    );
  }

  async createZone(auth: AuthContext, dto: DeliveryZoneDto, meta: RequestMeta) {
    if (dto.organizationId)
      await this.orgs.assertCapability(auth, dto.organizationId, OrgCapability.MANAGE_LISTINGS);
    const z = await this.prisma.deliveryZone.create({
      data: {
        ownerUserId: dto.organizationId ? null : auth.userId,
        organizationId: dto.organizationId ?? null,
        name: dto.name,
        city: dto.city,
        feeAmount: BigInt(dto.feeAmount),
        currency: 'XOF',
        leadTimeHours: dto.leadTimeHours ?? 24,
      },
    });
    await this.audit.log(
      {
        event: 'delivery_zone.created',
        actorUserId: auth.userId,
        resourceType: 'delivery_zone',
        resourceId: z.id,
      },
      meta,
    );
    return json(z);
  }

  async disableZone(auth: AuthContext, id: string): Promise<void> {
    const z = await this.prisma.deliveryZone.findUnique({ where: { id } });
    if (!z) throw ApiError.notFound('Zone introuvable');
    if (z.organizationId)
      await this.orgs.assertCapability(auth, z.organizationId, OrgCapability.MANAGE_LISTINGS);
    else if (z.ownerUserId !== auth.userId) throw ApiError.notFound('Zone introuvable');
    await this.prisma.deliveryZone.update({ where: { id }, data: { isActive: false } });
  }
}
