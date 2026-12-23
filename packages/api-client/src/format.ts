/** Formats d'affichage (§10.5) : montants en unités mineures de leur devise, dates au fuseau du pays. */
const MINOR_UNITS: Record<string, number> = { XOF: 0, XAF: 0, GHS: 2, NGN: 2, EUR: 2, USD: 2 };

export function formatMoney(amountMinor: number, currency = 'XOF', locale = 'fr-BF'): string {
  const digits = MINOR_UNITS[currency] ?? 2;
  const value = amountMinor / 10 ** digits;
  if (currency === 'XOF' || currency === 'XAF')
    return `${new Intl.NumberFormat(locale, { maximumFractionDigits: 0 }).format(value)} F CFA`;
  return new Intl.NumberFormat(locale, { style: 'currency', currency, minimumFractionDigits: digits }).format(
    value,
  );
}

export function formatDate(
  iso: string | Date,
  opts: { timeZone?: string; locale?: string; time?: boolean } = {},
): string {
  return new Intl.DateTimeFormat(opts.locale ?? 'fr-BF', {
    timeZone: opts.timeZone ?? 'Africa/Ouagadougou',
    dateStyle: 'medium',
    ...(opts.time ? { timeStyle: 'short' } : {}),
  }).format(typeof iso === 'string' ? new Date(iso) : iso);
}

export const PRICE_UNIT_LABEL: Record<string, string> = {
  HOUR: 'heure',
  DAY: 'jour',
  WEEK: 'semaine',
  MONTH: 'mois',
};
