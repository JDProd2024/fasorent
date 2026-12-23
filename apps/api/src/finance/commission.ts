import { CommissionRule, FeePayer, Prisma } from '@prisma/client';
import { bps } from '../bookings/pricing';

type Db = Prisma.TransactionClient;

/**
 * Règle de commission applicable (§6.4, EX-31) : pays, payeur, date d'effet ; la catégorie la plus
 * précise de la chaîne (sous-catégorie, puis parents, puis règle par défaut du pays) l'emporte,
 * puis la priorité la plus haute. Les règles sont versionnées : jamais modifiées, remplacées.
 */
export async function resolveCommissionRule(
  db: Db,
  countryCode: string,
  categoryChain: string[], // de la feuille vers la racine
  payer: FeePayer,
  ownerType: 'INDIVIDUAL' | 'PROFESSIONAL',
  at: Date,
): Promise<CommissionRule | null> {
  const rules = await db.commissionRule.findMany({
    where: {
      countryCode,
      payer,
      ownerType: { in: ['ANY', ownerType] },
      effectiveFrom: { lte: at },
      OR: [{ effectiveTo: null }, { effectiveTo: { gt: at } }],
      AND: [{ OR: [{ categoryId: null }, { categoryId: { in: categoryChain } }] }],
    },
  });
  const depth = (r: CommissionRule) =>
    r.categoryId ? categoryChain.indexOf(r.categoryId) : categoryChain.length;
  return (
    rules.sort(
      (a, b) =>
        depth(a) - depth(b) ||
        b.priority - a.priority ||
        b.effectiveFrom.getTime() - a.effectiveFrom.getTime(),
    )[0] ?? null
  );
}

export function commissionAmount(rule: CommissionRule | null, base: bigint): bigint {
  if (!rule) return 0n;
  const pct = rule.rateBps ? bps(base, rule.rateBps) : 0n;
  let v = pct + (rule.fixedAmount ?? 0n);
  if (rule.minAmount != null && v < rule.minAmount) v = rule.minAmount;
  if (rule.maxAmount != null && v > rule.maxAmount) v = rule.maxAmount;
  return v > base ? base : v;
}
