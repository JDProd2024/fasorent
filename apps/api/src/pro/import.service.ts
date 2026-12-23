import { Injectable } from '@nestjs/common';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { ErrorCode, OrgCapability } from '@fasorent/types';
import { ApiError } from '../common/api-error';
import { RequestMeta } from '../common/request-context';
import { AuthContext } from '../auth/decorators';
import { CreateListingDto } from '../listings/dto';
import { ListingsService } from '../listings/listings.service';
import { OrganizationsService } from '../organizations/organizations.service';
import { PrismaService } from '../prisma/prisma.service';
import { parseCsv, toCsv } from './csv';

export const IMPORT_MAX_ROWS = 1000;

/** Colonnes reconnues ; les attributs de catégorie s'écrivent « attr:<clé> ». */
export const IMPORT_COLUMNS = [
  'titre',
  'description',
  'categorie',
  'prix',
  'unite',
  'caution',
  'quantite',
  'mode',
  'etat',
  'ville',
  'commune',
  'quartier',
  'agence',
  'duree_min_heures',
  'duree_max_heures',
  'preparation_minutes',
  'conditions',
] as const;

const UNITS: Record<string, string> = { heure: 'HOUR', jour: 'DAY', semaine: 'WEEK', mois: 'MONTH' };
const MODES: Record<string, string> = {
  instantane: 'INSTANT',
  instantané: 'INSTANT',
  demande: 'REQUEST',
  verifie: 'VERIFIED',
  vérifié: 'VERIFIED',
};

export interface ImportLineError {
  line: number;
  errors: string[];
}

/**
 * Import d'annonces en CSV (§9.1, REC-019) : chaque ligne valide devient un brouillon (la publication
 * passe par la modération) ; chaque ligne en erreur est signalée avec son numéro et ses motifs.
 * En simulation (dryRun), rien n'est écrit.
 */
@Injectable()
export class ImportService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly listings: ListingsService,
    private readonly orgs: OrganizationsService,
  ) {}

  async importListings(
    auth: AuthContext,
    csv: unknown,
    organizationId: string | undefined,
    dryRun: boolean,
    meta: RequestMeta,
  ) {
    if (typeof csv !== 'string' || !csv.trim())
      throw ApiError.badRequest(ErrorCode.VALIDATION_FAILED, 'Envoyez le fichier en Content-Type: text/csv');
    if (organizationId) await this.orgs.access(auth, organizationId, OrgCapability.MANAGE_LISTINGS);
    let rows: string[][];
    try {
      rows = parseCsv(csv);
    } catch (e) {
      throw ApiError.unprocessable(ErrorCode.VALIDATION_FAILED, `CSV illisible : ${(e as Error).message}`);
    }
    const [header, ...data] = rows;
    if (!header || !data.length) throw ApiError.unprocessable(ErrorCode.VALIDATION_FAILED, 'Fichier vide');
    if (data.length > IMPORT_MAX_ROWS)
      throw ApiError.unprocessable(
        ErrorCode.VALIDATION_FAILED,
        `Au plus ${IMPORT_MAX_ROWS} lignes par import`,
      );
    const cols = header.map((h) => h.trim().toLowerCase());
    const unknown = cols.filter(
      (c) => !(IMPORT_COLUMNS as readonly string[]).includes(c) && !c.startsWith('attr:'),
    );
    const missing = ['titre', 'description', 'categorie', 'prix', 'unite', 'ville'].filter(
      (c) => !cols.includes(c),
    );
    if (unknown.length || missing.length)
      throw ApiError.unprocessable(ErrorCode.VALIDATION_FAILED, 'En-tête invalide', {
        unknown,
        missing,
        expected: IMPORT_COLUMNS,
      });

    const categories = new Map(
      (await this.prisma.category.findMany({ select: { id: true, slug: true } })).map((c) => [c.slug, c.id]),
    );
    const agencies = organizationId
      ? await this.prisma.agency.findMany({
          where: { organizationId, deletedAt: null },
          select: { id: true, name: true },
        })
      : [];
    const created: { line: number; listingId: string }[] = [];
    const errors: ImportLineError[] = [];

    for (const [i, cells] of data.entries()) {
      const line = i + 2; // la ligne 1 est l'en-tête
      const get = (k: string) => (cells[cols.indexOf(k)] ?? '').trim();
      const errs: string[] = [];
      if (cells.length > cols.length) errs.push(`${cells.length} colonnes au lieu de ${cols.length}`);
      const num = (k: string, scale = 1) => {
        const v = get(k).replace(/[\s\u202f]/g, '');
        if (!v) return undefined;
        const n = Number(v.replace(',', '.'));
        if (!Number.isFinite(n)) errs.push(`${k} : nombre attendu`);
        return Number.isFinite(n) ? Math.round(n * scale) : undefined;
      };
      const categoryId = categories.get(get('categorie'));
      if (!categoryId) errs.push(`categorie : « ${get('categorie')} » inconnue`);
      const unit = UNITS[get('unite').toLowerCase()] ?? get('unite').toUpperCase();
      const agencyName = get('agence');
      const agency = agencyName
        ? agencies.find((a) => a.name.toLowerCase() === agencyName.toLowerCase() || a.id === agencyName)
        : undefined;
      if (agencyName && !agency) errs.push(`agence : « ${agencyName} » inconnue`);
      const attributes: Record<string, unknown> = {};
      for (const c of cols.filter((x) => x.startsWith('attr:'))) {
        const v = get(c);
        if (v === '') continue;
        const k = c.slice(5);
        attributes[k] = /^-?\d+([.,]\d+)?$/.test(v)
          ? Number(v.replace(',', '.'))
          : v === 'oui'
            ? true
            : v === 'non'
              ? false
              : v.includes('|')
                ? v.split('|')
                : v;
      }
      const plain = {
        organizationId,
        agencyId: agency?.id,
        categoryId,
        title: get('titre'),
        description: get('description'),
        condition: get('etat') ? get('etat').toUpperCase() : undefined,
        bookingMode: get('mode')
          ? (MODES[get('mode').toLowerCase()] ?? get('mode').toUpperCase())
          : undefined,
        basePriceAmount: num('prix'),
        basePriceUnit: unit,
        depositAmount: num('caution'),
        quantity: num('quantite'),
        minDurationMinutes: num('duree_min_heures', 60),
        maxDurationMinutes: num('duree_max_heures', 60),
        preparationMinutes: num('preparation_minutes'),
        conditions: get('conditions') || undefined,
        city: get('ville'),
        commune: get('commune') || undefined,
        district: get('quartier') || undefined,
        attributes: Object.keys(attributes).length ? attributes : undefined,
      };
      const dto = plainToInstance(CreateListingDto, plain);
      for (const v of await validate(dto, { whitelist: true, forbidNonWhitelisted: true }))
        errs.push(
          ...Object.values(v.constraints ?? {}).map((m) => `${v.property} : ${m}`),
          ...(v.children?.length ? [`${v.property} : valeur invalide`] : []),
        );
      if (errs.length) {
        errors.push({ line, errors: [...new Set(errs)] });
        continue;
      }
      if (dryRun) continue;
      try {
        const l = (await this.listings.create(auth, dto, meta)) as { id: string };
        created.push({ line, listingId: l.id });
      } catch (e) {
        const msg =
          e instanceof ApiError
            ? `${e.code} : ${e.message}${e.details ? ` ${JSON.stringify(e.details)}` : ''}`
            : 'erreur interne';
        errors.push({ line, errors: [msg] });
      }
    }
    return {
      dryRun,
      total: data.length,
      created: created.length,
      failed: errors.length,
      listings: created,
      errors,
    };
  }

  async exportListings(auth: AuthContext, organizationId?: string): Promise<string> {
    const scope = organizationId ? await this.orgs.access(auth, organizationId, OrgCapability.VIEW) : null;
    const rows = await this.prisma.listing.findMany({
      where: {
        deletedAt: null,
        ...(organizationId
          ? { organizationId, ...(scope?.agencyId ? { agencyId: scope.agencyId } : {}) }
          : { ownerUserId: auth.userId, organizationId: null }),
      },
      include: {
        category: { select: { slug: true } },
        agency: { select: { name: true } },
        _count: { select: { assets: { where: { status: { not: 'RETIRED' } } } } },
      },
      orderBy: { createdAt: 'asc' },
      take: 10_000,
    });
    const unit = Object.fromEntries(Object.entries(UNITS).map(([k, v]) => [v, k]));
    return toCsv(
      [
        'id',
        'statut',
        'titre',
        'description',
        'categorie',
        'prix',
        'unite',
        'caution',
        'quantite',
        'mode',
        'ville',
        'commune',
        'quartier',
        'agence',
      ],
      rows.map((l) => [
        l.id,
        l.status,
        l.title,
        l.description,
        l.category.slug,
        l.basePriceAmount,
        unit[l.basePriceUnit] ?? l.basePriceUnit,
        l.depositAmount,
        l._count.assets,
        l.bookingMode,
        l.city,
        l.commune,
        l.district,
        l.agency?.name,
      ]),
    );
  }
}
