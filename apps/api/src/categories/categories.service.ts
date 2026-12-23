import { Injectable } from '@nestjs/common';
import {
  AttributeType,
  Category,
  CategoryAttribute,
  AttributeOption,
  Prisma,
  RegulationLevel,
} from '@prisma/client';
import { ErrorCode } from '@fasorent/types';
import { ApiError } from '../common/api-error';
import { RequestMeta } from '../common/request-context';
import { pickLabel } from '../common/validation/labels';
import { AuditService } from '../audit/audit.service';
import { AuthContext } from '../auth/decorators';
import { PrismaService } from '../prisma/prisma.service';
import {
  CreateAttributeDto,
  CreateCategoryDto,
  OptionDto,
  TranslationDto,
  UpdateAttributeDto,
  UpdateCategoryDto,
  UpdateOptionDto,
} from './dto';

type CategoryWithT = Category & {
  categoryTranslations: { locale: string; name: string; description: string | null }[];
};
export type AttributeWithOptions = CategoryAttribute & { attributeOptions: AttributeOption[] };

const REGULATION_RANK: Record<RegulationLevel, number> = { NONE: 0, REINFORCED: 1, FORBIDDEN: 2 };
const NON_FILTERABLE: AttributeType[] = ['PHOTO', 'DOCUMENT', 'LONG_TEXT', 'TEXT'];
const WITH_OPTIONS: AttributeType[] = ['SELECT', 'MULTI_SELECT'];

/**
 * Catalogue administrable (§3.2, §3.3) : une catégorie ou un attribut créé ici apparaît sans
 * redéploiement. Une sous-catégorie hérite des attributs et du niveau de réglementation de ses parents.
 * La table est petite (quelques centaines de lignes) : elle est relue en entier et parcourue en mémoire.
 */
@Injectable()
export class CategoriesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  async all(): Promise<Map<string, CategoryWithT>> {
    const rows = await this.prisma.category.findMany({
      include: { categoryTranslations: { select: { locale: true, name: true, description: true } } },
      orderBy: [{ position: 'asc' }, { slug: 'asc' }],
    });
    return new Map(rows.map((c) => [c.id, c]));
  }

  /** Chaîne racine → catégorie. */
  chain(all: Map<string, CategoryWithT>, id: string): CategoryWithT[] {
    const out: CategoryWithT[] = [];
    for (let c = all.get(id); c; c = c.parentId ? all.get(c.parentId) : undefined) {
      out.unshift(c);
      if (out.length > 20) break; // garde-fou ; les cycles sont refusés à l'écriture
    }
    return out;
  }

  /** Active si elle et tous ses parents le sont. */
  isActive(all: Map<string, CategoryWithT>, id: string): boolean {
    const chain = this.chain(all, id);
    return chain.length > 0 && chain.every((c) => c.isActive);
  }

  /** Niveau de réglementation effectif : le plus strict de la chaîne. */
  regulation(all: Map<string, CategoryWithT>, id: string): RegulationLevel {
    return this.chain(all, id).reduce<RegulationLevel>(
      (acc, c) => (REGULATION_RANK[c.regulationLevel] > REGULATION_RANK[acc] ? c.regulationLevel : acc),
      'NONE',
    );
  }

  descendants(all: Map<string, CategoryWithT>, id: string, activeOnly = true): string[] {
    const out = [id];
    for (let i = 0; i < out.length; i++) {
      for (const c of all.values()) if (c.parentId === out[i] && (!activeOnly || c.isActive)) out.push(c.id);
    }
    return out;
  }

  /** Attributs effectifs (hérités puis propres), actifs, avec leurs options actives. */
  async effectiveAttributes(
    categoryId: string,
    all?: Map<string, CategoryWithT>,
  ): Promise<AttributeWithOptions[]> {
    const map = all ?? (await this.all());
    const ids = this.chain(map, categoryId).map((c) => c.id);
    const rows = await this.prisma.categoryAttribute.findMany({
      where: { categoryId: { in: ids }, isActive: true },
      include: {
        attributeOptions: { where: { isActive: true }, orderBy: [{ position: 'asc' }, { value: 'asc' }] },
      },
    });
    return rows.sort(
      (a, b) =>
        ids.indexOf(a.categoryId) - ids.indexOf(b.categoryId) ||
        a.position - b.position ||
        a.key.localeCompare(b.key),
    );
  }

  label(c: CategoryWithT, locale: string): { name: string; description: string | null } {
    const t =
      c.categoryTranslations.find((x) => x.locale === locale) ??
      c.categoryTranslations.find((x) => x.locale === 'fr');
    return { name: t?.name ?? c.slug, description: t?.description ?? null };
  }

  // ─── public ───

  async tree(locale: string) {
    const all = await this.all();
    const node = (c: CategoryWithT): unknown => ({
      id: c.id,
      slug: c.slug,
      ...this.label(c, locale),
      regulationLevel: c.regulationLevel,
      timeGranularity: c.timeGranularity,
      children: [...all.values()].filter((x) => x.parentId === c.id && x.isActive).map(node),
    });
    return [...all.values()].filter((c) => !c.parentId && c.isActive).map(node);
  }

  async publicBySlug(slug: string, locale: string) {
    const all = await this.all();
    const c = [...all.values()].find((x) => x.slug === slug);
    if (!c || !this.isActive(all, c.id)) throw ApiError.notFound('Catégorie introuvable');
    const attributes = (await this.effectiveAttributes(c.id, all)).filter(
      (a) => a.isVisible && !a.isSensitive,
    );
    return {
      id: c.id,
      slug: c.slug,
      ...this.label(c, locale),
      regulationLevel: this.regulation(all, c.id),
      timeGranularity: c.timeGranularity,
      defaultBookingMode: c.defaultBookingMode,
      breadcrumb: this.chain(all, c.id).map((x) => ({
        id: x.id,
        slug: x.slug,
        name: this.label(x, locale).name,
      })),
      children: [...all.values()]
        .filter((x) => x.parentId === c.id && x.isActive)
        .map((x) => ({ id: x.id, slug: x.slug, name: this.label(x, locale).name })),
      attributes: attributes.map((a) => publicAttribute(a, locale)),
    };
  }

  // ─── administration ───

  async adminList() {
    const all = await this.all();
    return [...all.values()].map((c) => ({
      ...c,
      effectiveRegulation: this.regulation(all, c.id),
      effectiveActive: this.isActive(all, c.id),
    }));
  }

  async adminGet(id: string) {
    const c = await this.prisma.category.findUnique({
      where: { id },
      include: {
        categoryTranslations: true,
        categoryAttributes: {
          include: { attributeOptions: { orderBy: { position: 'asc' } } },
          orderBy: { position: 'asc' },
        },
      },
    });
    if (!c) throw ApiError.notFound('Catégorie introuvable');
    return c;
  }

  async create(auth: AuthContext, dto: CreateCategoryDto, meta: RequestMeta) {
    this.assertTranslations(dto.translations);
    if (dto.regulationLevel && dto.regulationLevel !== 'NONE' && !dto.justification) {
      throw ApiError.badRequest(
        ErrorCode.VALIDATION_FAILED,
        'Justification obligatoire pour une catégorie réglementée',
      );
    }
    if (dto.parentId) await this.findOrThrow(dto.parentId);
    const { translations, justification, ...data } = dto;
    try {
      return await this.prisma.$transaction(async (tx) => {
        const c = await tx.category.create({
          data: { ...data, categoryTranslations: { create: translations } },
          include: { categoryTranslations: true },
        });
        await this.audit.adminAction(
          {
            actorUserId: auth.userId,
            action: 'category.create',
            resourceType: 'category',
            resourceId: c.id,
            justification,
            after: toJson(c),
          },
          meta,
          tx,
        );
        return c;
      });
    } catch (e) {
      throw uniqueToConflict(e, 'Ce slug est déjà utilisé');
    }
  }

  async update(auth: AuthContext, id: string, dto: UpdateCategoryDto, meta: RequestMeta) {
    const before = await this.findOrThrow(id);
    const sensitive =
      (dto.regulationLevel && dto.regulationLevel !== before.regulationLevel) ||
      (dto.isActive === false && before.isActive);
    if (sensitive && !dto.justification) {
      throw ApiError.badRequest(
        ErrorCode.VALIDATION_FAILED,
        'Justification obligatoire pour changer la réglementation ou désactiver une catégorie',
      );
    }
    if (dto.parentId !== undefined && dto.parentId !== before.parentId && dto.parentId !== null) {
      const all = await this.all();
      if (!all.has(dto.parentId)) throw ApiError.notFound('Catégorie parente introuvable');
      if (this.descendants(all, id, false).includes(dto.parentId)) {
        throw ApiError.badRequest(
          ErrorCode.CATEGORY_CYCLE,
          'Une catégorie ne peut pas devenir l’enfant de sa propre descendance',
        );
      }
    }
    const { justification, ...data } = dto;
    return this.prisma.$transaction(async (tx) => {
      const after = await tx.category.update({ where: { id }, data });
      await this.audit.adminAction(
        {
          actorUserId: auth.userId,
          action: 'category.update',
          resourceType: 'category',
          resourceId: id,
          justification,
          before: toJson(before),
          after: toJson(after),
        },
        meta,
        tx,
      );
      return after;
    });
  }

  async upsertTranslation(auth: AuthContext, id: string, t: TranslationDto, meta: RequestMeta) {
    await this.findOrThrow(id);
    return this.prisma.$transaction(async (tx) => {
      const row = await tx.categoryTranslation.upsert({
        where: { categoryId_locale: { categoryId: id, locale: t.locale } },
        update: { name: t.name, description: t.description },
        create: { categoryId: id, ...t },
      });
      await this.audit.adminAction(
        {
          actorUserId: auth.userId,
          action: 'category.translation',
          resourceType: 'category',
          resourceId: id,
          after: toJson(row),
        },
        meta,
        tx,
      );
      return row;
    });
  }

  async createAttribute(auth: AuthContext, categoryId: string, dto: CreateAttributeDto, meta: RequestMeta) {
    await this.findOrThrow(categoryId);
    if (dto.type === 'MEASURE' && !dto.unit)
      throw ApiError.unprocessable(ErrorCode.ATTRIBUTE_INVALID, 'Unité obligatoire pour une mesure');
    if (WITH_OPTIONS.includes(dto.type) !== Boolean(dto.options?.length)) {
      throw ApiError.unprocessable(
        ErrorCode.ATTRIBUTE_INVALID,
        'Les listes (SELECT, MULTI_SELECT) et elles seules ont des options',
      );
    }
    if (dto.isFilterable && NON_FILTERABLE.includes(dto.type))
      throw ApiError.unprocessable(
        ErrorCode.ATTRIBUTE_INVALID,
        `Un attribut ${dto.type} n’est pas filtrable`,
      );
    const all = await this.all();
    const family = [
      ...this.chain(all, categoryId),
      ...this.descendants(all, categoryId, false)
        .slice(1)
        .map((d) => all.get(d)!),
    ].map((c) => c.id);
    const clash = await this.prisma.categoryAttribute.findFirst({
      where: { categoryId: { in: family }, key: dto.key },
    });
    if (clash)
      throw ApiError.conflict(ErrorCode.CONFLICT, 'Cette clé existe déjà dans la famille de catégories');

    const { options, ...data } = dto;
    return this.prisma.$transaction(async (tx) => {
      const a = await tx.categoryAttribute.create({
        data: {
          ...data,
          categoryId,
          labels: dto.labels,
          attributeOptions: options
            ? { create: options.map((o, i) => ({ ...o, position: o.position ?? i })) }
            : undefined,
        },
        include: { attributeOptions: true },
      });
      await this.audit.adminAction(
        {
          actorUserId: auth.userId,
          action: 'attribute.create',
          resourceType: 'category_attribute',
          resourceId: a.id,
          after: toJson(a),
        },
        meta,
        tx,
      );
      return a;
    });
  }

  /** Clé et type sont immuables : les valeurs déjà saisies dans les annonces en dépendent. */
  async updateAttribute(auth: AuthContext, id: string, dto: UpdateAttributeDto, meta: RequestMeta) {
    const before = await this.prisma.categoryAttribute.findUnique({ where: { id } });
    if (!before) throw ApiError.notFound('Attribut introuvable');
    if (dto.isFilterable && NON_FILTERABLE.includes(before.type))
      throw ApiError.unprocessable(
        ErrorCode.ATTRIBUTE_INVALID,
        `Un attribut ${before.type} n’est pas filtrable`,
      );
    return this.prisma.$transaction(async (tx) => {
      const after = await tx.categoryAttribute.update({
        where: { id },
        data: { ...dto, labels: dto.labels },
      });
      await this.audit.adminAction(
        {
          actorUserId: auth.userId,
          action: 'attribute.update',
          resourceType: 'category_attribute',
          resourceId: id,
          before: toJson(before),
          after: toJson(after),
        },
        meta,
        tx,
      );
      return after;
    });
  }

  async addOption(auth: AuthContext, attributeId: string, dto: OptionDto, meta: RequestMeta) {
    const a = await this.prisma.categoryAttribute.findUnique({ where: { id: attributeId } });
    if (!a) throw ApiError.notFound('Attribut introuvable');
    if (!WITH_OPTIONS.includes(a.type))
      throw ApiError.unprocessable(ErrorCode.ATTRIBUTE_INVALID, 'Cet attribut n’a pas d’options');
    try {
      return await this.prisma.$transaction(async (tx) => {
        const o = await tx.attributeOption.create({
          data: { attributeId, value: dto.value, labels: dto.labels, position: dto.position ?? 0 },
        });
        await this.audit.adminAction(
          {
            actorUserId: auth.userId,
            action: 'attribute_option.create',
            resourceType: 'attribute_option',
            resourceId: o.id,
            after: toJson(o),
          },
          meta,
          tx,
        );
        return o;
      });
    } catch (e) {
      throw uniqueToConflict(e, 'Cette valeur existe déjà');
    }
  }

  async updateOption(auth: AuthContext, id: string, dto: UpdateOptionDto, meta: RequestMeta) {
    const before = await this.prisma.attributeOption.findUnique({ where: { id } });
    if (!before) throw ApiError.notFound('Option introuvable');
    return this.prisma.$transaction(async (tx) => {
      const after = await tx.attributeOption.update({ where: { id }, data: { ...dto, labels: dto.labels } });
      await this.audit.adminAction(
        {
          actorUserId: auth.userId,
          action: 'attribute_option.update',
          resourceType: 'attribute_option',
          resourceId: id,
          before: toJson(before),
          after: toJson(after),
        },
        meta,
        tx,
      );
      return after;
    });
  }

  private async findOrThrow(id: string): Promise<Category> {
    const c = await this.prisma.category.findUnique({ where: { id } });
    if (!c) throw ApiError.notFound('Catégorie introuvable');
    return c;
  }

  private assertTranslations(ts: TranslationDto[]): void {
    if (!ts.some((t) => t.locale === 'fr'))
      throw ApiError.badRequest(ErrorCode.VALIDATION_FAILED, 'Traduction française obligatoire');
    if (new Set(ts.map((t) => t.locale)).size !== ts.length)
      throw ApiError.badRequest(ErrorCode.VALIDATION_FAILED, 'Une seule traduction par langue');
  }
}

export function publicAttribute(a: AttributeWithOptions, locale: string) {
  return {
    key: a.key,
    type: a.type,
    label: pickLabel(a.labels, locale),
    unit: a.unit,
    isRequired: a.isRequired,
    isFilterable: a.isFilterable,
    options: a.attributeOptions.map((o) => ({ value: o.value, label: pickLabel(o.labels, locale) })),
  };
}

function toJson(v: unknown): Prisma.InputJsonValue {
  return JSON.parse(JSON.stringify(v, (_, x) => (typeof x === 'bigint' ? x.toString() : x)));
}

export function uniqueToConflict(e: unknown, message: string): unknown {
  if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002')
    return ApiError.conflict(ErrorCode.CONFLICT, message);
  return e;
}
