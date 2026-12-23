import { ListingAttribute, Prisma } from '@prisma/client';
import { ErrorCode } from '@fasorent/types';
import { ApiError } from '../common/api-error';
import { pickLabel } from '../common/validation/labels';
import { AttributeWithOptions } from '../categories/categories.service';

export type AttributeInput = Record<string, unknown>;

/** Colonnes de listing_attributes renseignées pour une valeur. */
export type AttributeColumns = Omit<Prisma.ListingAttributeUncheckedCreateInput, 'listingId' | 'attributeId'>;

const DATE = /^\d{4}-\d{2}-\d{2}$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function invalid(key: string, message: string): never {
  throw ApiError.unprocessable(ErrorCode.ATTRIBUTE_INVALID, `${key} : ${message}`, { key });
}

function isDate(v: unknown): v is string {
  return typeof v === 'string' && DATE.test(v) && !Number.isNaN(Date.parse(`${v}T00:00:00Z`));
}

/**
 * Valide une valeur selon le type de l'attribut (§3.3) et la convertit en colonnes.
 * Les médias (PHOTO, DOCUMENT) sont vérifiés à part : ils doivent appartenir au propriétaire.
 */
export function encodeAttribute(a: AttributeWithOptions, value: unknown): AttributeColumns {
  const k = a.key;
  switch (a.type) {
    case 'TEXT':
      if (typeof value !== 'string' || !value.trim() || value.length > 200)
        invalid(k, 'texte de 1 à 200 caractères');
      return { valueText: value.trim() };
    case 'LONG_TEXT':
      if (typeof value !== 'string' || !value.trim() || value.length > 5000)
        invalid(k, 'texte de 1 à 5000 caractères');
      return { valueText: value.trim() };
    case 'INTEGER':
      if (!Number.isInteger(value) || Math.abs(value as number) > 1e9) invalid(k, 'nombre entier attendu');
      return { valueNumber: new Prisma.Decimal(value as number) };
    case 'DECIMAL':
    case 'MEASURE':
      if (typeof value !== 'number' || !Number.isFinite(value) || Math.abs(value) > 1e12)
        invalid(k, 'nombre attendu');
      return { valueNumber: new Prisma.Decimal(value) };
    case 'BOOLEAN':
      if (typeof value !== 'boolean') invalid(k, 'vrai ou faux attendu');
      return { valueBool: value };
    case 'SELECT': {
      const o = a.attributeOptions.find((x) => x.value === value);
      if (!o) invalid(k, `valeur parmi : ${a.attributeOptions.map((x) => x.value).join(', ')}`);
      return { optionIds: [o.id] };
    }
    case 'MULTI_SELECT': {
      if (!Array.isArray(value) || value.length === 0 || value.length > 50)
        invalid(k, 'liste de 1 à 50 valeurs attendue');
      const ids = [...new Set(value)].map(
        (v) =>
          a.attributeOptions.find((x) => x.value === v)?.id ?? invalid(k, `valeur inconnue : ${String(v)}`),
      );
      return { optionIds: ids };
    }
    case 'DATE':
      if (!isDate(value)) invalid(k, 'date AAAA-MM-JJ attendue');
      return { valueDate: new Date(`${value}T00:00:00Z`) };
    case 'DATE_RANGE': {
      const v = value as { from?: unknown; to?: unknown };
      if (typeof v !== 'object' || v === null || !isDate(v.from) || !isDate(v.to) || v.to < v.from)
        invalid(k, '{ from, to } en AAAA-MM-JJ, to ≥ from');
      return { valueDate: new Date(`${v.from}T00:00:00Z`), valueDateTo: new Date(`${v.to}T00:00:00Z`) };
    }
    case 'PHOTO':
    case 'DOCUMENT':
      if (typeof value !== 'string' || !UUID.test(value)) invalid(k, 'identifiant de média attendu');
      return { mediaId: value };
  }
}

/** Valeur lisible par l'API (même forme qu'en entrée). */
export function decodeAttribute(a: AttributeWithOptions, row: ListingAttribute): unknown {
  switch (a.type) {
    case 'TEXT':
    case 'LONG_TEXT':
      return row.valueText;
    case 'INTEGER':
    case 'DECIMAL':
    case 'MEASURE':
      return row.valueNumber === null ? null : Number(row.valueNumber);
    case 'BOOLEAN':
      return row.valueBool;
    case 'SELECT':
      return a.attributeOptions.find((o) => o.id === row.optionIds[0])?.value ?? null;
    case 'MULTI_SELECT':
      return row.optionIds.map((id) => a.attributeOptions.find((o) => o.id === id)?.value).filter(Boolean);
    case 'DATE':
      return row.valueDate?.toISOString().slice(0, 10) ?? null;
    case 'DATE_RANGE':
      return row.valueDate && row.valueDateTo
        ? { from: row.valueDate.toISOString().slice(0, 10), to: row.valueDateTo.toISOString().slice(0, 10) }
        : null;
    case 'PHOTO':
    case 'DOCUMENT':
      return row.mediaId;
  }
}

/** Libellé d'une valeur pour l'affichage public. */
export function displayAttribute(a: AttributeWithOptions, value: unknown, locale: string): string {
  if (value === null || value === undefined) return '';
  if (a.type === 'SELECT')
    return pickLabel(a.attributeOptions.find((o) => o.value === value)?.labels, locale);
  if (a.type === 'MULTI_SELECT')
    return (value as string[])
      .map((v) => pickLabel(a.attributeOptions.find((o) => o.value === v)?.labels, locale))
      .join(', ');
  if (a.type === 'BOOLEAN') return value ? (locale === 'en' ? 'Yes' : 'Oui') : locale === 'en' ? 'No' : 'Non';
  if (a.type === 'DATE_RANGE') return `${(value as { from: string }).from} → ${(value as { to: string }).to}`;
  return a.unit ? `${value} ${a.unit}` : String(value);
}
