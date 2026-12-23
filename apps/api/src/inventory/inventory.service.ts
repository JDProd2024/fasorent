import { Injectable } from '@nestjs/common';
import { Asset, Listing, Prisma } from '@prisma/client';
import { ErrorCode, OrgCapability } from '@fasorent/types';
import { ApiError } from '../common/api-error';
import { RequestMeta } from '../common/request-context';
import { AuditService } from '../audit/audit.service';
import { AuthContext } from '../auth/decorators';
import { ListingsService } from '../listings/listings.service';
import {
  BlockDto,
  CreateAssetDto,
  InventoryLocationDto,
  MaintenanceDto,
  PeriodDto,
  UpdateAssetDto,
} from '../listings/dto';
import { OrganizationsService } from '../organizations/organizations.service';
import { PrismaService } from '../prisma/prisma.service';

const MAX_PERIOD_MS = 366 * 86_400_000;

/**
 * Biens physiques (§3.6) : unités, lieux de stockage, maintenance et blocages. Une maintenance ou un
 * blocage occupe l'unité dans asset_occupancies ; la contrainte d'exclusion de la base refuse tout
 * chevauchement avec une réservation ou un autre blocage, même sous accès concurrent.
 */
@Injectable()
export class InventoryService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly listings: ListingsService,
    private readonly orgs: OrganizationsService,
    private readonly audit: AuditService,
  ) {}

  async assets(auth: AuthContext, listingId: string) {
    await this.listings.manageable(auth, listingId);
    return this.prisma.asset.findMany({
      where: { listingId },
      include: { location: { select: { id: true, name: true } } },
      orderBy: { inventoryNumber: 'asc' },
    });
  }

  async asset(auth: AuthContext, id: string) {
    const asset = await this.ownAsset(auth, id);
    const [maintenance, occupancies] = await Promise.all([
      this.prisma.maintenanceRecord.findMany({
        where: { assetId: id },
        orderBy: { startsAt: 'desc' },
        take: 100,
      }),
      this.prisma.assetOccupancy.findMany({
        where: { assetId: id, releasedAt: null, endsAt: { gt: new Date() } },
        orderBy: { startsAt: 'asc' },
        take: 200,
      }),
    ]);
    return { ...asset, maintenance: maintenance.map(money), upcomingOccupancies: occupancies };
  }

  async createAsset(auth: AuthContext, listingId: string, dto: CreateAssetDto, meta: RequestMeta) {
    const listing = await this.listings.manageable(auth, listingId);
    if (dto.locationId) await this.assertLocation(listing, dto.locationId);
    const count = await this.prisma.asset.count({ where: { listingId } });
    if (count >= 500)
      throw ApiError.unprocessable(ErrorCode.VALIDATION_FAILED, '500 unités au plus par annonce');
    try {
      const asset = await this.prisma.asset.create({
        data: {
          listingId,
          inventoryNumber: dto.inventoryNumber ?? `U-${String(count + 1).padStart(3, '0')}`,
          condition: dto.condition,
          locationId: dto.locationId,
          notes: dto.notes,
        },
      });
      await this.audit.log(
        { event: 'asset.created', actorUserId: auth.userId, resourceType: 'asset', resourceId: asset.id },
        meta,
      );
      return asset;
    } catch (e) {
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002')
        throw ApiError.conflict(ErrorCode.CONFLICT, 'Numéro d’inventaire déjà utilisé pour cette annonce');
      throw e;
    }
  }

  async updateAsset(auth: AuthContext, id: string, dto: UpdateAssetDto, meta: RequestMeta) {
    const asset = await this.ownAsset(auth, id);
    if (asset.status === 'RETIRED')
      throw ApiError.conflict(
        ErrorCode.INVALID_TRANSITION,
        'Unité retirée : elle ne peut plus être modifiée',
      );
    const listing = await this.prisma.listing.findUniqueOrThrow({ where: { id: asset.listingId } });
    if (dto.locationId) await this.assertLocation(listing, dto.locationId);
    if (dto.status === 'RETIRED') {
      const busy = await this.prisma.assetOccupancy.count({
        where: {
          assetId: id,
          releasedAt: null,
          source: { in: ['BOOKING', 'HOLD'] },
          endsAt: { gt: new Date() },
        },
      });
      if (busy)
        throw ApiError.conflict(
          ErrorCode.OCCUPANCY_CONFLICT,
          'Unité réservée : impossible de la retirer avant la fin des réservations',
        );
    }
    const updated = await this.prisma.asset.update({
      where: { id },
      data: { ...dto, retiredAt: dto.status === 'RETIRED' ? new Date() : undefined },
    });
    await this.audit.log(
      {
        event: 'asset.updated',
        actorUserId: auth.userId,
        resourceType: 'asset',
        resourceId: id,
        metadata: { fields: Object.keys(dto) },
      },
      meta,
    );
    return updated;
  }

  /** Maintenance planifiée : fiche de maintenance + blocage + occupation, dans une seule transaction. */
  async maintenance(auth: AuthContext, assetId: string, dto: MaintenanceDto, meta: RequestMeta) {
    const asset = await this.ownAsset(auth, assetId);
    if (asset.status === 'RETIRED') throw ApiError.conflict(ErrorCode.INVALID_TRANSITION, 'Unité retirée');
    const { startsAt, endsAt } = period(dto);
    return this.occupy(async (tx) => {
      const record = await tx.maintenanceRecord.create({
        data: {
          assetId,
          startsAt,
          endsAt,
          description: dto.description,
          costAmount: dto.costAmount === undefined ? undefined : BigInt(dto.costAmount),
          createdById: auth.userId,
        },
      });
      const block = await tx.availabilityBlock.create({
        data: {
          listingId: asset.listingId,
          assetId,
          startsAt,
          endsAt,
          reason: 'MAINTENANCE',
          note: dto.description,
          createdById: auth.userId,
        },
      });
      await tx.assetOccupancy.create({
        data: { assetId, startsAt, endsAt, source: 'BLOCK', blockId: block.id },
      });
      await this.audit.log(
        {
          event: 'asset.maintenance_planned',
          actorUserId: auth.userId,
          resourceType: 'asset',
          resourceId: assetId,
          metadata: { blockId: block.id },
        },
        meta,
        tx,
      );
      return { ...money(record), blockId: block.id };
    });
  }

  /** Blocage manuel d'une unité, ou de toutes les unités actives de l'annonce. */
  async block(auth: AuthContext, listingId: string, dto: BlockDto, meta: RequestMeta) {
    await this.listings.manageable(auth, listingId);
    const { startsAt, endsAt } = period(dto);
    const assets = await this.prisma.asset.findMany({
      where: { listingId, status: { not: 'RETIRED' }, ...(dto.assetId ? { id: dto.assetId } : {}) },
    });
    if (dto.assetId && assets.length === 0) throw ApiError.notFound('Unité introuvable');
    if (assets.length === 0)
      throw ApiError.unprocessable(ErrorCode.VALIDATION_FAILED, 'Aucune unité active à bloquer');
    return this.occupy(async (tx) => {
      const block = await tx.availabilityBlock.create({
        data: {
          listingId,
          assetId: dto.assetId,
          startsAt,
          endsAt,
          reason: 'MANUAL',
          note: dto.note,
          createdById: auth.userId,
        },
      });
      await tx.assetOccupancy.createMany({
        data: assets.map((a) => ({
          assetId: a.id,
          startsAt,
          endsAt,
          source: 'BLOCK' as const,
          blockId: block.id,
        })),
      });
      await this.audit.log(
        {
          event: 'listing.block_created',
          actorUserId: auth.userId,
          resourceType: 'listing',
          resourceId: listingId,
          metadata: { blockId: block.id },
        },
        meta,
        tx,
      );
      return block;
    });
  }

  async blocks(auth: AuthContext, listingId: string) {
    await this.listings.manageable(auth, listingId);
    return this.prisma.availabilityBlock.findMany({
      where: { listingId, deletedAt: null, endsAt: { gt: new Date() } },
      orderBy: { startsAt: 'asc' },
    });
  }

  async removeBlock(auth: AuthContext, listingId: string, blockId: string, meta: RequestMeta): Promise<void> {
    await this.listings.manageable(auth, listingId);
    const block = await this.prisma.availabilityBlock.findFirst({
      where: { id: blockId, listingId, deletedAt: null },
    });
    if (!block) throw ApiError.notFound('Blocage introuvable');
    await this.prisma.$transaction(async (tx) => {
      const now = new Date();
      await tx.availabilityBlock.update({ where: { id: blockId }, data: { deletedAt: now } });
      await tx.assetOccupancy.updateMany({ where: { blockId, releasedAt: null }, data: { releasedAt: now } });
      await this.audit.log(
        {
          event: 'listing.block_removed',
          actorUserId: auth.userId,
          resourceType: 'listing',
          resourceId: listingId,
          metadata: { blockId },
        },
        meta,
        tx,
      );
    });
  }

  // ─── lieux de stockage ───

  async createLocation(auth: AuthContext, dto: InventoryLocationDto) {
    if (dto.organizationId)
      await this.orgs.assertCapability(auth, dto.organizationId, OrgCapability.MANAGE_LISTINGS);
    const { organizationId, ...data } = dto;
    return this.prisma.inventoryLocation.create({
      data: { ...data, ...(organizationId ? { organizationId } : { ownerUserId: auth.userId }) },
    });
  }

  async locations(auth: AuthContext, organizationId?: string) {
    if (organizationId) await this.orgs.assertCapability(auth, organizationId, OrgCapability.VIEW);
    return this.prisma.inventoryLocation.findMany({
      where: { deletedAt: null, ...(organizationId ? { organizationId } : { ownerUserId: auth.userId }) },
      orderBy: { name: 'asc' },
    });
  }

  // ─── interne ───

  private async ownAsset(auth: AuthContext, id: string): Promise<Asset> {
    const asset = await this.prisma.asset.findUnique({
      where: { id },
      include: { location: { select: { id: true, name: true } } },
    });
    if (!asset) throw ApiError.notFound('Unité introuvable');
    await this.listings.manageable(auth, asset.listingId);
    return asset;
  }

  private async assertLocation(listing: Listing, locationId: string): Promise<void> {
    const loc = await this.prisma.inventoryLocation.findFirst({ where: { id: locationId, deletedAt: null } });
    const same =
      loc &&
      (listing.organizationId
        ? loc.organizationId === listing.organizationId
        : loc.ownerUserId === listing.ownerUserId);
    if (!same) throw ApiError.notFound('Lieu de stockage introuvable');
  }

  private async occupy<T>(fn: (tx: Prisma.TransactionClient) => Promise<T>): Promise<T> {
    try {
      return await this.prisma.$transaction(fn);
    } catch (e) {
      if (
        String((e as Error)?.message).includes('asset_occupancies_no_overlap') ||
        (e as { meta?: { code?: string } })?.meta?.code === '23P01'
      ) {
        throw ApiError.conflict(
          ErrorCode.OCCUPANCY_CONFLICT,
          'Période déjà occupée (réservation, maintenance ou blocage)',
        );
      }
      throw e;
    }
  }
}

function period(dto: PeriodDto): { startsAt: Date; endsAt: Date } {
  const startsAt = new Date(dto.startsAt);
  const endsAt = new Date(dto.endsAt);
  if (endsAt <= startsAt)
    throw ApiError.unprocessable(ErrorCode.VALIDATION_FAILED, 'La fin doit être postérieure au début');
  if (endsAt.getTime() - startsAt.getTime() > MAX_PERIOD_MS)
    throw ApiError.unprocessable(ErrorCode.VALIDATION_FAILED, 'Période d’un an au plus');
  if (endsAt.getTime() < Date.now())
    throw ApiError.unprocessable(ErrorCode.VALIDATION_FAILED, 'Période déjà passée');
  return { startsAt, endsAt };
}

function money<T extends { costAmount: bigint | null }>(r: T) {
  return { ...r, costAmount: r.costAmount === null ? null : Number(r.costAmount) };
}
