import { Injectable } from '@nestjs/common';
import { Listing, ListingAttribute, ListingStatus, MediaFile, Prisma, RegulationLevel } from '@prisma/client';
import {
  ErrorCode,
  FLAG_REGULATED_CATEGORIES,
  LISTING_TRANSITIONS,
  ListingAction,
  MEDIA_LIMITS,
  OrgCapability,
} from '@fasorent/types';
import { ApiError } from '../common/api-error';
import { orgListingQuota } from '../pro/limits';
import { RequestMeta } from '../common/request-context';
import { AuditService } from '../audit/audit.service';
import { emitEvent } from '../audit/outbox';
import { AuthContext } from '../auth/decorators';
import { AttributeWithOptions, CategoriesService } from '../categories/categories.service';
import { MediaService } from '../media/media.service';
import { OrganizationsService } from '../organizations/organizations.service';
import { PrismaService } from '../prisma/prisma.service';
import { AttributeColumns, decodeAttribute, displayAttribute, encodeAttribute } from './attributes';
import { CreateListingDto, MyListingsQuery, SetMediaDto, UpdateListingDto } from './dto';

type Tx = Prisma.TransactionClient;

const DETAIL_INCLUDE = {
  listingAttributes: true,
  listingMedia: { include: { media: true }, orderBy: { position: 'asc' } },
  owner: { select: { id: true, userProfile: { select: { displayName: true } } } },
  organization: { select: { id: true, name: true } },
  _count: { select: { assets: { where: { status: { not: 'RETIRED' } } } } },
} satisfies Prisma.ListingInclude;

type ListingDetail = Prisma.ListingGetPayload<{ include: typeof DETAIL_INCLUDE }>;
export type ViewMode = 'public' | 'owner' | 'moderator';

/** Statuts dans lesquels le propriétaire peut modifier l'annonce. */
const EDITABLE: ListingStatus[] = ['DRAFT', 'SUBMITTED', 'REFUSED', 'PUBLISHED'];
/** Champs dont la modification renvoie une annonce publiée en modération. */
const MATERIAL_FIELDS = ['title', 'description', 'categoryId'] as const;

/**
 * Annonces (§3.4, §3.5). Toute transition passe par LISTING_TRANSITIONS et par une mise à jour
 * conditionnée au statut lu (verrou optimiste) : deux actions concurrentes ne peuvent pas
 * produire un état que la machine à états n'autorise pas.
 */
@Injectable()
export class ListingsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly categories: CategoriesService,
    private readonly media: MediaService,
    private readonly orgs: OrganizationsService,
    private readonly audit: AuditService,
  ) {}

  // ─────────────────────────── accès ───────────────────────────

  /** Annonce que l'appelant peut gérer : la sienne, ou celle d'une organisation où il a la capacité. 404 sinon. */
  async manageable(auth: AuthContext, id: string): Promise<Listing> {
    const l = await this.prisma.listing.findFirst({ where: { id, deletedAt: null } });
    if (!l) throw ApiError.notFound('Annonce introuvable');
    if (l.organizationId)
      await this.orgs.assertAgency(auth, l.organizationId, OrgCapability.MANAGE_LISTINGS, l.agencyId);
    else if (l.ownerUserId !== auth.userId) throw ApiError.notFound('Annonce introuvable');
    return l;
  }

  // ─────────────────────────── catégorie ───────────────────────────

  /**
   * Une annonce se publie dans une sous-catégorie active. Catégorie interdite : jamais. Catégorie
   * réglementée : seulement si le drapeau A-02 est ouvert, et avec passage obligatoire en vérification.
   */
  async assertCategory(
    categoryId: string,
  ): Promise<{ regulation: RegulationLevel; attributes: AttributeWithOptions[] }> {
    const all = await this.categories.all();
    const c = all.get(categoryId);
    if (!c || !this.categories.isActive(all, categoryId)) {
      throw ApiError.unprocessable(ErrorCode.CATEGORY_INACTIVE, 'Catégorie inexistante ou désactivée');
    }
    if ([...all.values()].some((x) => x.parentId === categoryId && x.isActive)) {
      throw ApiError.unprocessable(ErrorCode.CATEGORY_INACTIVE, 'Choisissez une sous-catégorie');
    }
    const regulation = this.categories.regulation(all, categoryId);
    if (regulation === 'FORBIDDEN')
      throw ApiError.unprocessable(ErrorCode.CATEGORY_FORBIDDEN, 'Catégorie interdite à la location');
    if (regulation === 'REINFORCED') {
      const flag = await this.prisma.featureFlag.findUnique({ where: { key: FLAG_REGULATED_CATEGORIES } });
      if (!flag?.enabled) {
        throw ApiError.unprocessable(
          ErrorCode.CATEGORY_REGULATED_DISABLED,
          'Catégorie réglementée pas encore ouverte (liste en cours de validation)',
        );
      }
    }
    return { regulation, attributes: await this.categories.effectiveAttributes(categoryId, all) };
  }

  // ─────────────────────────── propriétaire ───────────────────────────

  async create(auth: AuthContext, dto: CreateListingDto, meta: RequestMeta) {
    const { attributes: defs } = await this.assertCategory(dto.categoryId);
    let agencyId: string | null = null;
    if (dto.organizationId) {
      ({ agencyId } = await this.orgs.assertAgency(
        auth,
        dto.organizationId,
        OrgCapability.MANAGE_LISTINGS,
        dto.agencyId,
      ));
      if (agencyId) await this.orgs.agency(dto.organizationId, agencyId);
      const quota = await orgListingQuota(this.prisma, dto.organizationId);
      if (quota.used >= quota.limit)
        throw ApiError.forbidden(
          ErrorCode.PLAN_LIMIT_REACHED,
          'Plafond d’annonces de votre offre atteint',
          quota,
        );
    } else if (dto.agencyId)
      throw ApiError.badRequest(ErrorCode.VALIDATION_FAILED, 'Agence sans organisation');
    assertDurations(dto.minDurationMinutes, dto.maxDurationMinutes);
    const user = await this.prisma.user.findUniqueOrThrow({
      where: { id: auth.userId },
      include: { country: true },
    });
    const category = await this.prisma.category.findUniqueOrThrow({ where: { id: dto.categoryId } });
    const values = await this.encodeAll(auth.userId, defs, dto.attributes ?? {});

    const { attributes: _a, quantity = 1, basePriceAmount, depositAmount, ...fields } = dto;
    return this.prisma.$transaction(async (tx) => {
      const listing = await tx.listing.create({
        data: {
          ...fields,
          agencyId,
          ownerUserId: auth.userId,
          bookingMode: dto.bookingMode ?? category.defaultBookingMode,
          countryCode: user.countryCode,
          currency: user.country.currencyCode,
          basePriceAmount: BigInt(basePriceAmount),
          depositAmount: BigInt(depositAmount ?? 0),
        },
      });
      await this.writeAttributes(tx, listing.id, values);
      await tx.asset.createMany({
        data: Array.from({ length: quantity }, (_, i) => ({
          listingId: listing.id,
          inventoryNumber: `U-${String(i + 1).padStart(3, '0')}`,
          condition: dto.condition,
        })),
      });
      await this.audit.log(
        {
          event: 'listing.created',
          actorUserId: auth.userId,
          resourceType: 'listing',
          resourceId: listing.id,
        },
        meta,
        tx,
      );
      return this.detail(listing.id, 'owner', 'fr', tx);
    });
  }

  async update(auth: AuthContext, id: string, dto: UpdateListingDto, meta: RequestMeta) {
    const listing = await this.manageable(auth, id);
    assertEditable(listing.status);
    const categoryId = dto.categoryId ?? listing.categoryId;
    // La catégorie est revérifiée à chaque modification : elle a pu être fermée entre-temps.
    const { attributes: defs } = await this.assertCategory(categoryId);
    assertDurations(
      dto.minDurationMinutes ?? listing.minDurationMinutes ?? undefined,
      dto.maxDurationMinutes ?? listing.maxDurationMinutes ?? undefined,
    );
    const values = await this.encodeAll(listing.ownerUserId, defs, dto.attributes ?? {});

    const changedMaterial = MATERIAL_FIELDS.some((f) => dto[f] !== undefined && dto[f] !== listing[f]);
    const { attributes: _a, basePriceAmount, depositAmount, ...fields } = dto;

    return this.prisma.$transaction(async (tx) => {
      // Attributs de l'ancienne catégorie absents de la nouvelle : supprimés.
      if (categoryId !== listing.categoryId) {
        await tx.listingAttribute.deleteMany({
          where: { listingId: id, attributeId: { notIn: defs.map((d) => d.id) } },
        });
      }
      const attrsChanged = await this.writeAttributes(tx, id, values);
      const material = listing.status === 'PUBLISHED' && (changedMaterial || attrsChanged);
      const updated = await tx.listing.updateMany({
        where: { id, status: listing.status },
        data: {
          ...fields,
          updatedAt: new Date(), // jamais vide : Prisma ignorerait la requête et renverrait count = 0
          basePriceAmount: basePriceAmount === undefined ? undefined : BigInt(basePriceAmount),
          depositAmount: depositAmount === undefined ? undefined : BigInt(depositAmount),
          ...(material ? { status: LISTING_TRANSITIONS.material_edit.to, submittedAt: new Date() } : {}),
        },
      });
      if (updated.count === 0) throw concurrent();
      if (material)
        await emitEvent(tx, {
          aggregateType: 'listing',
          aggregateId: id,
          type: 'listing.resubmitted',
          payload: { listingId: id },
        });
      await this.audit.log(
        {
          event: 'listing.updated',
          actorUserId: auth.userId,
          resourceType: 'listing',
          resourceId: id,
          metadata: { fields: Object.keys(dto), resubmitted: material },
        },
        meta,
        tx,
      );
      return this.detail(id, 'owner', 'fr', tx);
    });
  }

  /** Remplace la liste ordonnée des médias (20 photos et 1 vidéo au plus, A-06). */
  async setMedia(auth: AuthContext, id: string, dto: SetMediaDto, meta: RequestMeta) {
    const listing = await this.manageable(auth, id);
    assertEditable(listing.status);
    const ids = dto.items.map((i) => i.mediaId);
    if (new Set(ids).size !== ids.length)
      throw ApiError.badRequest(ErrorCode.VALIDATION_FAILED, 'Média en double');
    const rows = await this.media.assertUsable(listing.ownerUserId, ids, ['LISTING_PHOTO', 'LISTING_VIDEO']);
    const byId = new Map<string, MediaFile>(rows.map((r) => [r.id, r]));
    const photos = ids.filter((i) => byId.get(i)!.purpose === 'LISTING_PHOTO');
    if (photos.length > MEDIA_LIMITS.LISTING_PHOTO.perListing)
      throw ApiError.unprocessable(ErrorCode.MEDIA_LIMIT_REACHED, '20 photos au plus par annonce');
    if (ids.length - photos.length > MEDIA_LIMITS.LISTING_VIDEO.perListing)
      throw ApiError.unprocessable(ErrorCode.MEDIA_LIMIT_REACHED, 'Une vidéo au plus par annonce');
    const covers = dto.items.filter((i) => i.isCover);
    if (covers.length > 1 || (covers[0] && byId.get(covers[0].mediaId)!.purpose !== 'LISTING_PHOTO')) {
      throw ApiError.unprocessable(
        ErrorCode.VALIDATION_FAILED,
        'Une seule couverture, qui doit être une photo',
      );
    }
    const cover = covers[0]?.mediaId ?? photos[0];

    const before = await this.prisma.listingMedia.findMany({
      where: { listingId: id },
      orderBy: { position: 'asc' },
    });
    const changed =
      before.map((m) => m.mediaId).join() !== ids.join() || before.find((m) => m.isCover)?.mediaId !== cover;

    return this.prisma.$transaction(async (tx) => {
      await tx.listingMedia.deleteMany({ where: { listingId: id } });
      await tx.listingMedia.createMany({
        data: ids.map((mediaId, position) => ({
          listingId: id,
          mediaId,
          position,
          isCover: mediaId === cover,
        })),
      });
      if (changed && listing.status === 'PUBLISHED') {
        const r = await tx.listing.updateMany({
          where: { id, status: 'PUBLISHED' },
          data: { status: 'SUBMITTED', submittedAt: new Date() },
        });
        if (r.count === 0) throw concurrent();
        await emitEvent(tx, {
          aggregateType: 'listing',
          aggregateId: id,
          type: 'listing.resubmitted',
          payload: { listingId: id },
        });
      }
      await this.audit.log(
        {
          event: 'listing.media_set',
          actorUserId: auth.userId,
          resourceType: 'listing',
          resourceId: id,
          metadata: { count: ids.length },
        },
        meta,
        tx,
      );
      return this.detail(id, 'owner', 'fr', tx);
    });
  }

  /** Soumission : contrôle de complétude, de catégorie et d'identité (A-21) avant la file de modération. */
  async submit(auth: AuthContext, id: string, meta: RequestMeta) {
    const listing = await this.manageable(auth, id);
    assertTransition(listing.status, 'submit');
    const { attributes: defs } = await this.assertCategory(listing.categoryId);

    const [values, photos] = await Promise.all([
      this.prisma.listingAttribute.findMany({ where: { listingId: id } }),
      this.prisma.listingMedia.count({
        where: { listingId: id, media: { purpose: 'LISTING_PHOTO', deletedAt: null, scanStatus: 'CLEAN' } },
      }),
    ]);
    const missing = defs
      .filter((d) => d.isRequired && !values.some((v) => v.attributeId === d.id))
      .map((d) => d.key);
    if (photos === 0) missing.unshift('photos');
    if (missing.length)
      throw ApiError.unprocessable(
        ErrorCode.LISTING_INCOMPLETE,
        `Annonce incomplète : ${missing.join(', ')}`,
        { missing },
      );
    await this.assertPublisherVerified(listing);

    return this.transition(listing, 'submit', { submittedAt: new Date() }, async (tx) => {
      await this.audit.log(
        { event: 'listing.submitted', actorUserId: auth.userId, resourceType: 'listing', resourceId: id },
        meta,
        tx,
      );
      await emitEvent(tx, {
        aggregateType: 'listing',
        aggregateId: id,
        type: 'listing.submitted',
        payload: { listingId: id },
      });
    });
  }

  async ownerAction(
    auth: AuthContext,
    id: string,
    action: 'withdraw' | 'archive' | 'unarchive',
    meta: RequestMeta,
  ) {
    const listing = await this.manageable(auth, id);
    return this.transition(listing, action, {}, (tx) =>
      this.audit.log(
        { event: `listing.${action}`, actorUserId: auth.userId, resourceType: 'listing', resourceId: id },
        meta,
        tx,
      ),
    );
  }

  /** Suppression logique (§3.5) : impossible tant qu'une réservation ou un blocage temporaire est en cours ou à venir. */
  async remove(auth: AuthContext, id: string, meta: RequestMeta): Promise<void> {
    const listing = await this.manageable(auth, id);
    const active = await this.prisma.assetOccupancy.count({
      where: {
        asset: { listingId: id },
        releasedAt: null,
        source: { in: ['BOOKING', 'HOLD'] },
        endsAt: { gt: new Date() },
      },
    });
    if (active)
      throw ApiError.conflict(
        ErrorCode.CONFLICT,
        'Réservations en cours ou à venir : archivez l’annonce plutôt que de la supprimer',
      );
    await this.prisma.$transaction(async (tx) => {
      await tx.listing.update({ where: { id }, data: { deletedAt: new Date() } });
      await tx.favorite.deleteMany({ where: { listingId: id } });
      await this.audit.log(
        {
          event: 'listing.deleted',
          actorUserId: auth.userId,
          resourceType: 'listing',
          resourceId: id,
          metadata: { status: listing.status },
        },
        meta,
        tx,
      );
    });
  }

  async mine(auth: AuthContext, q: MyListingsQuery, locale: string) {
    const scope = q.organizationId
      ? await this.orgs.access(auth, q.organizationId, OrgCapability.VIEW)
      : null;
    const rows = await this.prisma.listing.findMany({
      where: {
        deletedAt: null,
        status: q.status,
        ...(q.organizationId
          ? { organizationId: q.organizationId, ...(scope?.agencyId ? { agencyId: scope.agencyId } : {}) }
          : { ownerUserId: auth.userId, organizationId: null }),
      },
      include: DETAIL_INCLUDE,
      orderBy: { updatedAt: 'desc' },
      take: 200,
    });
    return Promise.all(rows.map((r) => this.render(r, 'owner', locale, true)));
  }

  async ownerDetail(auth: AuthContext, id: string, locale: string) {
    await this.manageable(auth, id);
    return this.detail(id, 'owner', locale);
  }

  // ─────────────────────────── public ───────────────────────────

  async publicDetail(id: string, locale: string) {
    const l = await this.prisma.listing.findFirst({ where: { id, status: 'PUBLISHED', deletedAt: null } });
    const all = await this.categories.all();
    if (!l || !this.categories.isActive(all, l.categoryId)) throw ApiError.notFound('Annonce introuvable');
    return this.detail(id, 'public', locale);
  }

  async favorite(auth: AuthContext, id: string, on: boolean): Promise<void> {
    if (!on) {
      await this.prisma.favorite.deleteMany({ where: { userId: auth.userId, listingId: id } });
      return;
    }
    const l = await this.prisma.listing.findFirst({ where: { id, status: 'PUBLISHED', deletedAt: null } });
    if (!l) throw ApiError.notFound('Annonce introuvable');
    await this.prisma.favorite.upsert({
      where: { userId_listingId: { userId: auth.userId, listingId: id } },
      update: {},
      create: { userId: auth.userId, listingId: id },
    });
  }

  async favorites(auth: AuthContext, locale: string) {
    const rows = await this.prisma.favorite.findMany({
      where: { userId: auth.userId, listing: { status: 'PUBLISHED', deletedAt: null } },
      include: { listing: { include: DETAIL_INCLUDE } },
      orderBy: { createdAt: 'desc' },
      take: 500,
    });
    return Promise.all(rows.map((r) => this.render(r.listing, 'public', locale, true)));
  }

  // ─────────────────────────── modération ───────────────────────────

  async moderate(
    auth: AuthContext,
    id: string,
    action: 'review' | 'approve' | 'refuse' | 'suspend' | 'restore',
    reason: string | undefined,
    meta: RequestMeta,
  ) {
    const listing = await this.prisma.listing.findFirst({ where: { id, deletedAt: null } });
    if (!listing) throw ApiError.notFound('Annonce introuvable');
    if (listing.ownerUserId === auth.userId)
      throw ApiError.forbidden(
        ErrorCode.CANNOT_MODIFY_SELF,
        'Un modérateur ne modère pas ses propres annonces',
      );
    assertTransition(listing.status, action);

    const extra: Prisma.ListingUpdateManyMutationInput = {};
    if (action === 'approve' || action === 'restore') {
      // Même la modération ne publie pas dans une catégorie fermée ou interdite.
      const { regulation } = await this.assertCategory(listing.categoryId);
      if (action === 'approve' && regulation === 'REINFORCED' && listing.status !== 'IN_REVIEW') {
        throw ApiError.conflict(
          ErrorCode.INVALID_TRANSITION,
          'Catégorie réglementée : passage en vérification obligatoire avant publication',
        );
      }
      if (action === 'approve') extra.publishedAt = new Date();
    }

    const kind = ({ approve: 'APPROVE', refuse: 'REFUSE', suspend: 'SUSPEND', restore: 'RESTORE' } as const)[
      action as 'approve'
    ];
    return this.transition(
      listing,
      action,
      extra,
      async (tx) => {
        if (kind) {
          await tx.moderationAction.create({
            data: {
              moderatorId: auth.userId,
              targetType: 'LISTING',
              targetId: id,
              action: kind,
              reason: reason ?? 'Conforme aux règles de publication',
            },
          });
        }
        if (action === 'approve') {
          await tx.listingAttribute.updateMany({
            where: { listingId: id, validatedAt: null, attribute: { requiresValidation: true } },
            data: { validatedAt: new Date() },
          });
        }
        const event = {
          approve: 'listing.published',
          restore: 'listing.published',
          refuse: 'listing.refused',
          suspend: 'listing.suspended',
          review: 'listing.in_review',
        }[action];
        await emitEvent(tx, {
          aggregateType: 'listing',
          aggregateId: id,
          type: event,
          payload: { listingId: id, ownerUserId: listing.ownerUserId, reason: reason ?? null },
        });
        await this.audit.log(
          {
            event: `moderation.listing.${action}`,
            actorUserId: auth.userId,
            resourceType: 'listing',
            resourceId: id,
            metadata: { reason: reason ?? null },
          },
          meta,
          tx,
        );
      },
      'moderator',
    );
  }

  async queue(status: ListingStatus[], limit: number, cursor?: string) {
    const rows = await this.prisma.listing.findMany({
      where: { status: { in: status }, deletedAt: null },
      include: DETAIL_INCLUDE,
      orderBy: [{ submittedAt: 'asc' }, { id: 'asc' }],
      take: limit + 1,
      ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}),
    });
    const page = rows.slice(0, limit);
    return {
      items: await Promise.all(page.map((r) => this.render(r, 'moderator', 'fr', true))),
      nextCursor: rows.length > limit ? page[page.length - 1]!.id : null,
    };
  }

  async moderatorDetail(id: string) {
    const l = await this.prisma.listing.findFirst({ where: { id, deletedAt: null } });
    if (!l) throw ApiError.notFound('Annonce introuvable');
    const history = await this.prisma.moderationAction.findMany({
      where: { targetType: 'LISTING', targetId: id },
      orderBy: { createdAt: 'desc' },
    });
    return { ...(await this.detail(id, 'moderator', 'fr')), moderationHistory: history };
  }

  // ─────────────────────────── interne ───────────────────────────

  private async transition(
    listing: Listing,
    action: ListingAction,
    extra: Prisma.ListingUpdateManyMutationInput,
    sideEffects: (tx: Tx) => Promise<unknown>,
    actor: 'owner' | 'moderator' = 'owner',
  ) {
    const t = LISTING_TRANSITIONS[action];
    if (t.actor !== actor) throw ApiError.forbidden();
    assertTransition(listing.status, action);
    return this.prisma.$transaction(async (tx) => {
      const r = await tx.listing.updateMany({
        where: { id: listing.id, status: listing.status },
        data: { ...extra, status: t.to },
      });
      if (r.count === 0) throw concurrent();
      await sideEffects(tx);
      return this.detail(listing.id, actor === 'moderator' ? 'moderator' : 'owner', 'fr', tx);
    });
  }

  /** A-21 : identité vérifiée pour publier ; vérification d'entreprise pour une organisation. */
  private async assertPublisherVerified(listing: Listing): Promise<void> {
    const where: Prisma.VerificationWhereInput = listing.organizationId
      ? { organizationId: listing.organizationId, kind: 'BUSINESS' }
      : { userId: listing.ownerUserId, kind: 'IDENTITY' };
    const latest = await this.prisma.verification.findFirst({
      where: { ...where, decidedAt: { not: null } },
      orderBy: { decidedAt: 'desc' },
    });
    const ok = latest?.status === 'VERIFIED' && (!latest.expiresAt || latest.expiresAt > new Date());
    if (!ok) {
      throw ApiError.forbidden(
        ErrorCode.IDENTITY_REQUIRED,
        listing.organizationId
          ? 'Vérification de l’entreprise requise pour publier'
          : 'Vérification d’identité requise pour publier',
      );
    }
  }

  private async encodeAll(ownerUserId: string, defs: AttributeWithOptions[], input: Record<string, unknown>) {
    const out: { def: AttributeWithOptions; columns: AttributeColumns | null }[] = [];
    for (const [key, value] of Object.entries(input)) {
      const def = defs.find((d) => d.key === key);
      if (!def)
        throw ApiError.unprocessable(
          ErrorCode.ATTRIBUTE_INVALID,
          `${key} : attribut inconnu pour cette catégorie`,
          { key },
        );
      if (value === null) {
        out.push({ def, columns: null });
        continue;
      }
      const columns = encodeAttribute(def, value);
      if (columns.mediaId)
        await this.media.assertUsable(
          ownerUserId,
          [columns.mediaId],
          [def.type === 'PHOTO' ? 'LISTING_PHOTO' : 'DOCUMENT'],
        );
      out.push({ def, columns });
    }
    return out;
  }

  /** Écrit les valeurs ; renvoie vrai si au moins une a changé. Une valeur modifiée perd sa validation. */
  private async writeAttributes(
    tx: Tx,
    listingId: string,
    values: { def: AttributeWithOptions; columns: AttributeColumns | null }[],
  ): Promise<boolean> {
    let changed = false;
    for (const { def, columns } of values) {
      const current = await tx.listingAttribute.findUnique({
        where: { listingId_attributeId: { listingId, attributeId: def.id } },
      });
      if (!columns) {
        if (current) {
          await tx.listingAttribute.delete({
            where: { listingId_attributeId: { listingId, attributeId: def.id } },
          });
          changed = true;
        }
        continue;
      }
      const blank = {
        valueText: null,
        valueNumber: null,
        valueBool: null,
        valueDate: null,
        valueDateTo: null,
        optionIds: [],
        mediaId: null,
      };
      const data = { ...blank, ...columns, validatedAt: null };
      if (current && sameValue(current, data)) continue;
      changed = true;
      await tx.listingAttribute.upsert({
        where: { listingId_attributeId: { listingId, attributeId: def.id } },
        update: data,
        create: { listingId, attributeId: def.id, ...data },
      });
    }
    return changed;
  }

  async detail(id: string, mode: ViewMode, locale: string, db: Tx | PrismaService = this.prisma) {
    const l = await db.listing.findUniqueOrThrow({ where: { id }, include: DETAIL_INCLUDE });
    return this.render(l, mode, locale, false);
  }

  /** Vue d'une annonce. Public : jamais d'attribut sensible, de document privé ni de média non contrôlé. */
  async render(l: ListingDetail, mode: ViewMode, locale: string, summary: boolean) {
    const all = await this.categories.all();
    const cat = all.get(l.categoryId);
    const media = await Promise.all(
      l.listingMedia
        .filter((m) => mode !== 'public' || (m.media.scanStatus === 'CLEAN' && !m.media.deletedAt))
        .map(async (m) => ({
          id: m.mediaId,
          kind: m.media.purpose === 'LISTING_VIDEO' ? 'video' : 'photo',
          isCover: m.isCover,
          width: m.media.width,
          height: m.media.height,
          url: await this.media.url(m.media, mode !== 'public'),
          variants: this.media.variantUrls(m.media),
        })),
    );
    const base = {
      id: l.id,
      title: l.title,
      status: mode === 'public' ? undefined : l.status,
      category: cat ? { id: cat.id, slug: cat.slug, name: this.categories.label(cat, locale).name } : null,
      price: { amount: Number(l.basePriceAmount), currency: l.currency, unit: l.basePriceUnit },
      deposit: { amount: Number(l.depositAmount), currency: l.currency },
      location: { city: l.city, commune: l.commune, district: l.district },
      cover: media.find((m) => m.isCover) ?? null,
      owner: l.organization
        ? { type: 'organization', id: l.organization.id, name: l.organization.name }
        : { type: 'user', id: l.owner.id, name: l.owner.userProfile?.displayName ?? null },
      publishedAt: l.publishedAt,
      updatedAt: mode === 'public' ? undefined : l.updatedAt,
    };
    if (summary) return base;

    const defs = await this.categories.effectiveAttributes(l.categoryId, all);
    const attributes = defs
      .filter((d) => mode !== 'public' || (d.isVisible && !d.isSensitive))
      .map((d) => {
        const row = l.listingAttributes.find((v) => v.attributeId === d.id);
        if (!row) return null;
        const value = decodeAttribute(d, row);
        return {
          key: d.key,
          type: d.type,
          label: displayLabel(d, locale),
          value,
          display: displayAttribute(d, value, locale),
          unit: d.unit,
          ...(mode === 'public' ? {} : { validated: Boolean(row.validatedAt), sensitive: d.isSensitive }),
        };
      })
      .filter(Boolean);

    return {
      ...base,
      description: l.description,
      condition: l.condition,
      bookingMode: l.bookingMode,
      durations: {
        minMinutes: l.minDurationMinutes,
        maxMinutes: l.maxDurationMinutes,
        preparationMinutes: l.preparationMinutes,
      },
      delivery: { pickup: l.pickupEnabled, owner: l.ownerDeliveryEnabled, partner: l.partnerDeliveryEnabled },
      conditions: l.conditions,
      location: {
        ...base.location,
        latitude: l.latitude === null ? null : Number(l.latitude),
        longitude: l.longitude === null ? null : Number(l.longitude),
      },
      attributes,
      media,
      units: l._count.assets,
      submittedAt: mode === 'public' ? undefined : l.submittedAt,
    };
  }
}

function displayLabel(d: AttributeWithOptions, locale: string): string {
  const labels = (d.labels ?? {}) as Record<string, string>;
  return labels[locale] ?? labels.fr ?? d.key;
}

function assertTransition(status: ListingStatus, action: ListingAction): void {
  if (!(LISTING_TRANSITIONS[action].from as readonly string[]).includes(status)) {
    throw ApiError.conflict(
      ErrorCode.INVALID_TRANSITION,
      `Action « ${action} » impossible depuis le statut ${status}`,
      { status, action },
    );
  }
}

function assertEditable(status: ListingStatus): void {
  if (!EDITABLE.includes(status))
    throw ApiError.conflict(ErrorCode.INVALID_TRANSITION, `Annonce non modifiable au statut ${status}`, {
      status,
    });
}

function assertDurations(min?: number, max?: number): void {
  if (min && max && max < min)
    throw ApiError.unprocessable(
      ErrorCode.VALIDATION_FAILED,
      'Durée maximale inférieure à la durée minimale',
    );
}

function concurrent() {
  return ApiError.conflict(ErrorCode.CONFLICT, 'L’annonce a changé entre-temps : rechargez-la');
}

function sameValue(a: ListingAttribute, b: Omit<AttributeColumns, 'validatedAt'>): boolean {
  const n = (x: unknown) => (x === null || x === undefined ? null : String(x));
  const d = (x: unknown) => (x instanceof Date ? x.toISOString().slice(0, 10) : n(x));
  return (
    n(a.valueText) === n(b.valueText) &&
    n(a.valueNumber) === n(b.valueNumber) &&
    n(a.valueBool) === n(b.valueBool) &&
    d(a.valueDate) === d(b.valueDate) &&
    d(a.valueDateTo) === d(b.valueDateTo) &&
    a.optionIds.join() === ((b.optionIds as string[] | undefined) ?? []).join() &&
    n(a.mediaId) === n(b.mediaId)
  );
}
