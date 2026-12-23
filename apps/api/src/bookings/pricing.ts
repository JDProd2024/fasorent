/**
 * Moteur de prix (§4.3, §4.4, A-07, A-08). Fonction pure : le serveur seul calcule le prix,
 * tout montant envoyé par le client est ignoré.
 *
 * Règles :
 * - la durée est arrondie au pas de la catégorie (heure ou jour entamé, A-07) ;
 * - chaque jour civil (heure de Ouagadougou = UTC, sans heure d'été) prend le premier prix applicable
 *   dans l'ordre A-08 : tarif personnalisé, puis saisonnier, puis prix de base ;
 * - un prix exprimé dans une autre unité est ramené au prorata (semaine = 7 jours, mois = 30 jours) ;
 * - la meilleure remise dégressive ou longue durée dont la durée minimale est atteinte s'applique
 *   ensuite aux jours qui ne sont pas au tarif personnalisé ;
 * - les montants sont des entiers en unité mineure (franc CFA), arrondis au franc le plus proche,
 *   une seule fois par ligne ; le total est la somme exacte des lignes.
 */

export type Unit = 'HOUR' | 'DAY' | 'WEEK' | 'MONTH';
export type Granularity = 'HOUR' | 'DAY';

export const UNIT_MINUTES: Record<Unit, number> = { HOUR: 60, DAY: 1_440, WEEK: 10_080, MONTH: 43_200 };
const DAY_MS = 86_400_000;

export interface PriceInput {
  startsAt: Date;
  endsAt: Date;
  quantity: number;
  granularity: Granularity;
  base: { amount: bigint; unit: Unit };
  seasonal: { startsOn: Date; endsOn: Date; amount: bigint; unit: Unit; name?: string | null }[];
  rules: {
    kind: 'DEGRESSIVE' | 'LONG_TERM' | 'CUSTOM';
    unit: Unit;
    minDurationMinutes: number | null;
    amount: bigint | null;
    percentOffBps: number | null;
    priority: number;
    validFrom: Date | null;
    validTo: Date | null;
  }[];
}

export interface PriceLine {
  kind: 'rental' | 'discount';
  label: string;
  source: 'custom' | 'seasonal' | 'base' | 'degressive';
  from?: string;
  to?: string;
  billedMinutes?: number;
  unitAmount?: string;
  unit?: Unit;
  quantity: number;
  amount: string;
}

export interface PriceResult {
  billedMinutes: number;
  lines: PriceLine[];
  /** Sous-total de location pour toutes les unités (après remise). */
  subtotal: bigint;
}

/** Arrondi au franc le plus proche d'une fraction positive num/den (moitié vers le haut). */
export function roundDiv(num: bigint, den: bigint): bigint {
  return (num * 2n + den) / (den * 2n);
}

export function billedMinutes(startsAt: Date, endsAt: Date, granularity: Granularity): number {
  const minutes = Math.ceil((endsAt.getTime() - startsAt.getTime()) / 60_000);
  const step = granularity === 'HOUR' ? 60 : 1_440;
  return Math.max(step, Math.ceil(minutes / step) * step);
}

type Rate = { amount: bigint; unit: Unit; source: 'custom' | 'seasonal' | 'base'; label: string };

export function computePrice(input: PriceInput): PriceResult {
  const { startsAt, granularity, quantity } = input;
  const total = billedMinutes(startsAt, input.endsAt, granularity);
  // Période facturée : du début à début + durée arrondie, découpée par jour civil.
  const billedEnd = new Date(startsAt.getTime() + total * 60_000);

  type Segment = { from: Date; to: Date; minutes: number; rate: Rate };
  const segments: Segment[] = [];
  let cursor = startsAt;
  while (cursor < billedEnd) {
    const dayStart = Math.floor(cursor.getTime() / DAY_MS) * DAY_MS;
    const next = new Date(Math.min(dayStart + DAY_MS, billedEnd.getTime()));
    const minutes = Math.round((next.getTime() - cursor.getTime()) / 60_000);
    segments.push({ from: cursor, to: next, minutes, rate: rateFor(input, cursor, new Date(dayStart)) });
    cursor = next;
  }

  // Regroupe les segments consécutifs au même tarif en une ligne lisible.
  const groups: Segment[] = [];
  for (const s of segments) {
    const last = groups.at(-1);
    if (last && sameRate(last.rate, s.rate)) {
      last.to = s.to;
      last.minutes += s.minutes;
    } else groups.push({ ...s });
  }

  const lines: PriceLine[] = [];
  let discountable = 0n;
  let subtotal = 0n;
  for (const g of groups) {
    const amount = roundDiv(
      g.rate.amount * BigInt(g.minutes) * BigInt(quantity),
      BigInt(UNIT_MINUTES[g.rate.unit]),
    );
    lines.push({
      kind: 'rental',
      label: g.rate.label,
      source: g.rate.source,
      from: g.from.toISOString(),
      to: g.to.toISOString(),
      billedMinutes: g.minutes,
      unitAmount: g.rate.amount.toString(),
      unit: g.rate.unit,
      quantity,
      amount: amount.toString(),
    });
    subtotal += amount;
    if (g.rate.source !== 'custom') discountable += amount;
  }

  const discount = bestDiscount(input, total);
  if (discount && discountable > 0n) {
    const off = roundDiv(discountable * BigInt(discount.percentOffBps!), 10_000n);
    if (off > 0n) {
      lines.push({
        kind: 'discount',
        label: `Remise ${discount.kind === 'LONG_TERM' ? 'longue durée' : 'dégressive'} ${discount.percentOffBps! / 100} %`,
        source: 'degressive',
        quantity,
        amount: (-off).toString(),
      });
      subtotal -= off;
    }
  }
  return { billedMinutes: total, lines, subtotal };
}

function rateFor(input: PriceInput, at: Date, day: Date): Rate {
  const custom = input.rules
    .filter(
      (r) =>
        r.kind === 'CUSTOM' &&
        r.amount !== null &&
        (!r.validFrom || r.validFrom <= at) &&
        (!r.validTo || r.validTo > at),
    )
    .sort((a, b) => b.priority - a.priority)[0];
  if (custom)
    return { amount: custom.amount!, unit: custom.unit, source: 'custom', label: 'Tarif personnalisé' };
  const season = input.seasonal.find((s) => s.startsOn <= day && s.endsOn >= day);
  if (season)
    return {
      amount: season.amount,
      unit: season.unit,
      source: 'seasonal',
      label: season.name ?? 'Tarif saisonnier',
    };
  return { amount: input.base.amount, unit: input.base.unit, source: 'base', label: 'Tarif de base' };
}

function sameRate(a: Rate, b: Rate): boolean {
  return a.amount === b.amount && a.unit === b.unit && a.source === b.source && a.label === b.label;
}

function bestDiscount(input: PriceInput, minutes: number) {
  return input.rules
    .filter(
      (r) =>
        (r.kind === 'DEGRESSIVE' || r.kind === 'LONG_TERM') &&
        r.percentOffBps !== null &&
        r.percentOffBps > 0 &&
        (r.minDurationMinutes ?? 0) <= minutes,
    )
    .sort((a, b) => b.percentOffBps! - a.percentOffBps! || b.priority - a.priority)[0];
}

/** Part d'un montant en points de base, arrondie au franc, avec bornes facultatives. */
export function bps(amount: bigint, rateBps: number, min?: bigint | null, max?: bigint | null): bigint {
  let v = roundDiv(amount * BigInt(rateBps), 10_000n);
  if (min != null && v < min) v = min;
  if (max != null && v > max) v = max;
  return v;
}
