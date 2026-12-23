/**
 * EX-19 / REC-007 : jeu de cas chiffrés, dans l'ordre de priorité A-08
 * (personnalisé > saisonnier > base, puis remise dégressive).
 */
import { billedMinutes, bps, computePrice, PriceInput, roundDiv } from './pricing';

const d = (s: string) => new Date(s);
const base = (over: Partial<PriceInput> = {}): PriceInput => ({
  startsAt: d('2027-03-01T08:00:00Z'),
  endsAt: d('2027-03-04T08:00:00Z'),
  quantity: 1,
  granularity: 'DAY',
  base: { amount: 10_000n, unit: 'DAY' },
  seasonal: [],
  rules: [],
  ...over,
});
const rule = (over: Partial<PriceInput['rules'][0]>): PriceInput['rules'][0] => ({
  kind: 'DEGRESSIVE',
  unit: 'DAY',
  minDurationMinutes: null,
  amount: null,
  percentOffBps: null,
  priority: 0,
  validFrom: null,
  validTo: null,
  ...over,
});

describe('moteur de prix', () => {
  it('cas 1 : 3 jours au tarif de base = 30 000', () => {
    const r = computePrice(base());
    expect(r.subtotal).toBe(30_000n);
    expect(r.lines).toHaveLength(1);
  });

  it('cas 2 : jour entamé facturé (3 j + 1 h → 4 jours)', () => {
    expect(computePrice(base({ endsAt: d('2027-03-04T09:00:00Z') })).subtotal).toBe(40_000n);
  });

  it('cas 3 : granularité horaire, 2 h 10 → 3 h à 1 500 F/h', () => {
    const r = computePrice(
      base({
        granularity: 'HOUR',
        base: { amount: 1_500n, unit: 'HOUR' },
        endsAt: d('2027-03-01T10:10:00Z'),
      }),
    );
    expect(r.billedMinutes).toBe(180);
    expect(r.subtotal).toBe(4_500n);
  });

  it('cas 4 : prix hebdomadaire ramené au prorata (35 000 F/sem, 3 jours = 15 000)', () => {
    expect(computePrice(base({ base: { amount: 35_000n, unit: 'WEEK' } })).subtotal).toBe(15_000n);
  });

  it('cas 5 : saison sur un jour sur trois → 10 000 + 15 000 + 10 000', () => {
    const r = computePrice(
      base({
        seasonal: [
          { startsOn: d('2027-03-02'), endsOn: d('2027-03-02'), amount: 15_000n, unit: 'DAY', name: 'Fête' },
        ],
      }),
    );
    expect(r.subtotal).toBe(35_000n);
    expect(r.lines.map((l) => l.source)).toEqual(['base', 'seasonal', 'base']);
  });

  it('cas 6 : le tarif personnalisé l’emporte sur le saisonnier', () => {
    const r = computePrice(
      base({
        seasonal: [{ startsOn: d('2027-03-01'), endsOn: d('2027-03-10'), amount: 15_000n, unit: 'DAY' }],
        rules: [rule({ kind: 'CUSTOM', amount: 8_000n })],
      }),
    );
    expect(r.subtotal).toBe(24_000n);
    expect(r.lines.every((l) => l.source === 'custom')).toBe(true);
  });

  it('cas 7 : la meilleure remise dégressive atteinte s’applique (10 % dès 3 jours, 20 % dès 7)', () => {
    const rules = [
      rule({ minDurationMinutes: 3 * 1440, percentOffBps: 1_000 }),
      rule({ kind: 'LONG_TERM', minDurationMinutes: 7 * 1440, percentOffBps: 2_000 }),
    ];
    expect(computePrice(base({ rules })).subtotal).toBe(27_000n);
    expect(computePrice(base({ rules, endsAt: d('2027-03-08T08:00:00Z') })).subtotal).toBe(56_000n);
  });

  it('cas 8 : la remise ne porte pas sur les jours au tarif personnalisé', () => {
    const r = computePrice(
      base({
        startsAt: d('2027-03-01T00:00:00Z'),
        endsAt: d('2027-03-04T00:00:00Z'),
        rules: [
          rule({ minDurationMinutes: 1440, percentOffBps: 5_000 }),
          rule({
            kind: 'CUSTOM',
            amount: 4_000n,
            validFrom: d('2027-03-03T00:00:00Z'),
            validTo: d('2027-03-05T00:00:00Z'),
          }),
        ],
      }),
    );
    // 2 jours base (20 000) − 50 % + 1 jour personnalisé 4 000
    expect(r.subtotal).toBe(14_000n);
  });

  it('cas 9 : quantité 3 et arrondi au franc une seule fois par ligne', () => {
    const r = computePrice(base({ quantity: 3, base: { amount: 10_001n, unit: 'WEEK' } }));
    // 10 001 × 3 jours × 3 unités / 7 = 12 858,43 → 12 858
    expect(r.subtotal).toBe(12_858n);
  });

  it('la somme des lignes est égale au sous-total', () => {
    const r = computePrice(
      base({
        endsAt: d('2027-03-09T08:00:00Z'),
        seasonal: [{ startsOn: d('2027-03-03'), endsOn: d('2027-03-04'), amount: 12_345n, unit: 'DAY' }],
        rules: [rule({ minDurationMinutes: 1440, percentOffBps: 750 })],
      }),
    );
    expect(r.lines.reduce((s, l) => s + BigInt(l.amount), 0n)).toBe(r.subtotal);
  });

  it('outils d’arrondi', () => {
    expect(roundDiv(5n, 2n)).toBe(3n);
    expect(roundDiv(4n, 3n)).toBe(1n);
    expect(bps(12_345n, 1_000)).toBe(1_235n);
    expect(bps(1_000n, 500, 100n)).toBe(100n);
    expect(bps(1_000_000n, 1_000, null, 50_000n)).toBe(50_000n);
    expect(billedMinutes(d('2027-01-01T00:00:00Z'), d('2027-01-01T00:20:00Z'), 'HOUR')).toBe(60);
  });
});
