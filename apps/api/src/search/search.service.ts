import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { ErrorCode, FLAG_REGULATED_CATEGORIES } from '@fasorent/types';
import { ApiError } from '../common/api-error';
import { AttributeWithOptions, CategoriesService } from '../categories/categories.service';
import { ListingsService } from '../listings/listings.service';
import { PrismaService } from '../prisma/prisma.service';
import { SearchQuery } from './dto';

const sql = Prisma.sql;
const MAX_ATTRIBUTE_FILTERS = 10;

/**
 * Recherche (§4.1) en SQL direct : plein texte français sans accents, fautes de frappe (trigrammes),
 * proximité PostGIS, prix, état, livraison, vérification, attributs filtrables et disponibilité
 * sur des dates. Seules les annonces publiées de catégories ouvertes sont visibles.
 */
@Injectable()
export class SearchService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly categories: CategoriesService,
    private readonly listings: ListingsService,
  ) {}

  /** Catégories dont les annonces sont visibles : actives, non interdites, réglementées si A-02 ouvert. */
  private async visibleCategories(rootSlug?: string): Promise<{ ids: string[]; root?: string }> {
    const all = await this.categories.all();
    const flag = await this.prisma.featureFlag.findUnique({ where: { key: FLAG_REGULATED_CATEGORIES } });
    const visible = (id: string) => {
      if (!this.categories.isActive(all, id)) return false;
      const r = this.categories.regulation(all, id);
      return r === 'NONE' || (r === 'REINFORCED' && Boolean(flag?.enabled));
    };
    if (!rootSlug) return { ids: [...all.keys()].filter(visible) };
    const root = [...all.values()].find((c) => c.slug === rootSlug);
    if (!root) throw ApiError.notFound('Catégorie introuvable');
    return { ids: this.categories.descendants(all, root.id).filter(visible), root: root.id };
  }

  async search(q: SearchQuery, raw: Record<string, unknown>, locale: string) {
    const { ids: categoryIds, root } = await this.visibleCategories(q.category);
    const where: Prisma.Sql[] = [
      sql`l.status = 'PUBLISHED'`,
      sql`l."deletedAt" IS NULL`,
      sql`l."categoryId" = ANY(${categoryIds}::uuid[])`,
    ];
    const keyword = q.q?.trim();
    let rank = sql`0`;
    if (keyword) {
      // Saisie simple : français (racines) ou forme exacte (noms de lieux), plus tolérance aux fautes
      // par trigrammes. Requête avec opérateurs (-exclusion, "expression", or) : français seul, telle
      // quelle — un « ou » entre deux configurations annulerait l'exclusion.
      const plain = /^[\p{L}\p{N}' ]+$/u.test(keyword) && !/\bor\b/i.test(keyword);
      const tsq = plain
        ? sql`(websearch_to_tsquery('fasorent_fr', ${keyword}) || websearch_to_tsquery('fasorent_simple', ${keyword}))`
        : sql`websearch_to_tsquery('fasorent_fr', ${keyword})`;
      where.push(
        plain ? sql`(l."searchVector" @@ ${tsq} OR ${keyword} <% l.title)` : sql`l."searchVector" @@ ${tsq}`,
      );
      rank = sql`(ts_rank_cd(l."searchVector", ${tsq}) + 0.5 * word_similarity(${keyword}, l.title))`;
    }
    for (const field of ['city', 'commune', 'district'] as const) {
      if (q[field])
        where.push(
          sql`unaccent(lower(${Prisma.raw(`l."${field}"`)})) = unaccent(lower(${q[field]!.trim()}))`,
        );
    }

    const geo = q.lat !== undefined && q.lng !== undefined;
    if ((q.lat === undefined) !== (q.lng === undefined))
      throw ApiError.badRequest(ErrorCode.VALIDATION_FAILED, 'lat et lng vont ensemble');
    const point = geo ? sql`ST_SetSRID(ST_MakePoint(${q.lng}, ${q.lat}), 4326)::geography` : null;
    if (point) where.push(sql`ST_DWithin(l.location, ${point}, ${(q.radiusKm ?? 10) * 1000})`);
    if (q.sort === 'distance' && !point)
      throw ApiError.badRequest(ErrorCode.VALIDATION_FAILED, 'Tri par distance : lat et lng requis');

    if (q.priceMin !== undefined) where.push(sql`l."basePriceAmount" >= ${q.priceMin}`);
    if (q.priceMax !== undefined) where.push(sql`l."basePriceAmount" <= ${q.priceMax}`);
    if (q.priceUnit) where.push(sql`l."basePriceUnit" = ${q.priceUnit}::"PriceUnit"`);
    if (q.condition?.length) where.push(sql`l.condition = ANY(${q.condition}::"ItemCondition"[])`);
    if (q.delivery?.length) {
      const col = {
        pickup: 'pickupEnabled',
        owner: 'ownerDeliveryEnabled',
        partner: 'partnerDeliveryEnabled',
      } as const;
      where.push(
        sql`(${Prisma.join(
          q.delivery.map((d) => Prisma.raw(`l."${col[d]}"`)),
          ' OR ',
        )})`,
      );
    }
    if (q.verified) where.push(verifiedClause());
    if (q.startsAt || q.endsAt) where.push(this.availability(q));
    if (root || q.category === undefined) where.push(...(await this.attributeFilters(raw, root)));

    const order = {
      relevance: keyword ? sql`rank DESC, l."publishedAt" DESC` : sql`l."publishedAt" DESC`,
      newest: sql`l."publishedAt" DESC`,
      price_asc: sql`l."basePriceAmount" ASC`,
      price_desc: sql`l."basePriceAmount" DESC`,
      distance: point ? sql`ST_Distance(l.location, ${point}) ASC` : sql`l."publishedAt" DESC`,
    }[q.sort ?? 'relevance'];
    const page = q.page ?? 1;
    const pageSize = q.pageSize ?? 20;
    const filter = Prisma.join(where, ' AND ');

    const [rows, total] = await Promise.all([
      this.prisma.$queryRaw<{ id: string; distance_m: number | null }[]>(sql`
        SELECT l.id, ${rank} AS rank, ${point ? sql`ST_Distance(l.location, ${point})` : sql`NULL::float8`} AS distance_m
        FROM listings l WHERE ${filter}
        ORDER BY ${order}, l.id
        LIMIT ${pageSize} OFFSET ${(page - 1) * pageSize}`),
      this.prisma.$queryRaw<{ n: bigint }[]>(sql`SELECT count(*) AS n FROM listings l WHERE ${filter}`),
    ]);
    // §4.1 : en tête de la première page, au plus 3 annonces sponsorisées qui répondent à la même
    // recherche, toujours marquées comme telles et jamais répétées dans les résultats ordinaires.
    const sponsoredRows =
      page === 1
        ? await this.prisma.$queryRaw<{ id: string; distance_m: number | null }[]>(sql`
            SELECT DISTINCT ON (l.id) l.id, ${point ? sql`ST_Distance(l.location, ${point})` : sql`NULL::float8`} AS distance_m
            FROM listings l JOIN sponsored_listings s ON s."listingId" = l.id
            WHERE ${filter} AND s."isActive" AND s.placement = 'search_top' AND s."startsAt" <= now() AND s."endsAt" > now()
            LIMIT 3`)
        : [];
    const sponsoredIds = new Set(sponsoredRows.map((r) => r.id));
    const all = [
      ...sponsoredRows.map((r) => ({ ...r, sponsored: true })),
      ...rows.filter((r) => !sponsoredIds.has(r.id)).map((r) => ({ ...r, sponsored: false })),
    ];

    const details = await this.prisma.listing.findMany({
      where: { id: { in: all.map((r) => r.id) } },
      include: {
        listingAttributes: true,
        listingMedia: { include: { media: true }, orderBy: { position: 'asc' } },
        owner: { select: { id: true, userProfile: { select: { displayName: true } } } },
        organization: { select: { id: true, name: true } },
        _count: { select: { assets: { where: { status: { not: 'RETIRED' } } } } },
      },
    });
    const byId = new Map(details.map((d) => [d.id, d]));
    const items = await Promise.all(
      all.map(async (r) => ({
        ...(await this.listings.render(byId.get(r.id)!, 'public', locale, true)),
        distanceKm: r.distance_m === null ? null : Math.round(Number(r.distance_m) / 100) / 10,
        sponsored: r.sponsored,
      })),
    );
    return { items, page, pageSize, total: Number(total[0]?.n ?? 0) };
  }

  /** Au moins `quantity` unités actives sans occupation chevauchant la période demandée. */
  private availability(q: SearchQuery): Prisma.Sql {
    if (!q.startsAt || !q.endsAt)
      throw ApiError.badRequest(ErrorCode.VALIDATION_FAILED, 'startsAt et endsAt vont ensemble');
    const s = new Date(q.startsAt);
    const e = new Date(q.endsAt);
    if (e <= s) throw ApiError.badRequest(ErrorCode.VALIDATION_FAILED, 'endsAt doit suivre startsAt');
    return sql`(
      SELECT count(*) FROM assets a
      WHERE a."listingId" = l.id AND a.status <> 'RETIRED'
        AND NOT EXISTS (
          SELECT 1 FROM asset_occupancies o
          WHERE o."assetId" = a.id AND o."releasedAt" IS NULL
            AND (o.source <> 'HOLD' OR o."expiresAt" > now())
            AND tstzrange(o."startsAt", o."endsAt", '[)') && tstzrange(${s}::timestamptz, ${e}::timestamptz, '[)')
        )
    ) >= ${q.quantity ?? 1}`;
  }

  /** Filtres a.<clé>… sur les attributs filtrables de la catégorie choisie (ou de toute catégorie). */
  private async attributeFilters(
    raw: Record<string, unknown>,
    rootCategoryId?: string,
  ): Promise<Prisma.Sql[]> {
    const params = Object.entries(raw).filter(([k]) => k.startsWith('a.'));
    if (params.length === 0) return [];
    if (params.length > MAX_ATTRIBUTE_FILTERS)
      throw ApiError.badRequest(
        ErrorCode.VALIDATION_FAILED,
        `${MAX_ATTRIBUTE_FILTERS} filtres d’attribut au plus`,
      );
    const defs: AttributeWithOptions[] = rootCategoryId
      ? await this.categories.effectiveAttributes(rootCategoryId)
      : await this.prisma.categoryAttribute.findMany({
          where: { isActive: true, isFilterable: true },
          include: { attributeOptions: { where: { isActive: true } } },
        });
    // Sous une catégorie, les attributs propres aux sous-catégories sont aussi filtrables.
    if (rootCategoryId) {
      const all = await this.categories.all();
      const below = this.categories.descendants(all, rootCategoryId).slice(1);
      if (below.length)
        defs.push(
          ...(await this.prisma.categoryAttribute.findMany({
            where: { categoryId: { in: below }, isActive: true },
            include: { attributeOptions: { where: { isActive: true } } },
          })),
        );
    }

    const clauses: Prisma.Sql[] = [];
    for (const [param, value] of params) {
      const [, key, bound] = param.split('.');
      const matching = defs.filter((d) => d.key === key && d.isFilterable && !d.isSensitive);
      if (!key || matching.length === 0)
        throw ApiError.badRequest(ErrorCode.ATTRIBUTE_INVALID, `Filtre inconnu : ${param}`);
      const type = matching[0]!.type;
      const ids = matching.map((d) => d.id);
      const str = Array.isArray(value) ? String(value[0]) : String(value);
      let cond: Prisma.Sql;
      if (['INTEGER', 'DECIMAL', 'MEASURE'].includes(type)) {
        const n = Number(str);
        if (!Number.isFinite(n))
          throw ApiError.badRequest(ErrorCode.ATTRIBUTE_INVALID, `${param} : nombre attendu`);
        cond =
          bound === 'min'
            ? sql`la."valueNumber" >= ${n}`
            : bound === 'max'
              ? sql`la."valueNumber" <= ${n}`
              : sql`la."valueNumber" = ${n}`;
      } else if (type === 'BOOLEAN') {
        if (str !== 'true' && str !== 'false')
          throw ApiError.badRequest(ErrorCode.ATTRIBUTE_INVALID, `${param} : true ou false`);
        cond = sql`la."valueBool" = ${str === 'true'}`;
      } else if (type === 'SELECT' || type === 'MULTI_SELECT') {
        const wanted = str.split(',').filter(Boolean);
        const optionIds = matching.flatMap((d) =>
          d.attributeOptions.filter((o) => wanted.includes(o.value)).map((o) => o.id),
        );
        if (optionIds.length === 0)
          throw ApiError.badRequest(ErrorCode.ATTRIBUTE_INVALID, `${param} : valeur inconnue`);
        cond = sql`la."optionIds" && ${optionIds}::uuid[]`;
      } else if (type === 'DATE') {
        if (!/^\d{4}-\d{2}-\d{2}$/.test(str))
          throw ApiError.badRequest(ErrorCode.ATTRIBUTE_INVALID, `${param} : date AAAA-MM-JJ`);
        cond =
          bound === 'min'
            ? sql`la."valueDate" >= ${str}::date`
            : bound === 'max'
              ? sql`la."valueDate" <= ${str}::date`
              : sql`la."valueDate" = ${str}::date`;
      } else {
        throw ApiError.badRequest(ErrorCode.ATTRIBUTE_INVALID, `${param} : attribut non filtrable`);
      }
      clauses.push(
        sql`EXISTS (SELECT 1 FROM listing_attributes la WHERE la."listingId" = l.id AND la."attributeId" = ANY(${ids}::uuid[]) AND ${cond})`,
      );
    }
    return clauses;
  }

  /** Suggestions de saisie : titres publiés proches (trigrammes), puis catégories. */
  async suggest(q: string, locale: string) {
    const { ids } = await this.visibleCategories();
    const titles = await this.prisma.$queryRaw<{ title: string }[]>(sql`
      SELECT title FROM (
        SELECT DISTINCT ON (lower(title)) title, word_similarity(${q}, title) AS s
        FROM listings l
        WHERE l.status = 'PUBLISHED' AND l."deletedAt" IS NULL AND l."categoryId" = ANY(${ids}::uuid[])
          AND (${q} <% l.title OR unaccent(lower(l.title)) LIKE '%' || unaccent(lower(${q})) || '%')
        ORDER BY lower(title), s DESC
      ) t ORDER BY s DESC LIMIT 8`);
    const all = await this.categories.all();
    const norm = (s: string) => s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
    // Les noms qui commencent par la saisie, puis les plus courts (catégories générales), d'abord.
    const nq = norm(q);
    const categories = ids
      .map((id) => ({ c: all.get(id)!, name: this.categories.label(all.get(id)!, locale).name }))
      .filter((x) => norm(x.name).includes(nq))
      .sort(
        (a, b) =>
          Number(!norm(a.name).startsWith(nq)) - Number(!norm(b.name).startsWith(nq)) ||
          a.name.length - b.name.length ||
          a.name.localeCompare(b.name, 'fr'),
      )
      .slice(0, 5)
      .map((x) => ({ slug: x.c.slug, name: x.name }));
    return { titles: titles.map((t) => t.title), categories };
  }
}

function verifiedClause(): Prisma.Sql {
  const latest = (subject: Prisma.Sql, kind: string) => sql`(
    SELECT v.status = 'VERIFIED' AND (v."expiresAt" IS NULL OR v."expiresAt" > now())
    FROM verifications v WHERE ${subject} AND v.kind = ${kind}::"VerificationKind" AND v."decidedAt" IS NOT NULL
    ORDER BY v."decidedAt" DESC LIMIT 1)`;
  return sql`COALESCE(CASE WHEN l."organizationId" IS NULL THEN ${latest(sql`v."userId" = l."ownerUserId"`, 'IDENTITY')} ELSE ${latest(sql`v."organizationId" = l."organizationId"`, 'BUSINESS')} END, false)`;
}
