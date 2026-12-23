import { Prisma } from '@prisma/client';

/** Sans abonnement actif, une organisation garde quelques annonces actives (offre gratuite). */
export const FREE_ORG_LIMITS = { listings: 10 } as const;

type Db = Pick<Prisma.TransactionClient, 'subscription' | 'listing'>;

/** Plafond d'annonces actives de l'organisation et nombre actuel. */
export async function orgListingQuota(
  db: Db,
  organizationId: string,
): Promise<{ limit: number; used: number; plan: string | null }> {
  const now = new Date();
  const s = await db.subscription.findFirst({
    where: {
      organizationId,
      status: 'ACTIVE',
      currentPeriodStart: { lte: now },
      currentPeriodEnd: { gt: now },
    },
    include: { plan: true },
  });
  const l = (s?.plan.limits ?? {}) as { listings?: number };
  const used = await db.listing.count({
    where: { organizationId, deletedAt: null, status: { not: 'ARCHIVED' } },
  });
  return {
    limit: s ? (l.listings ?? Number.MAX_SAFE_INTEGER) : FREE_ORG_LIMITS.listings,
    used,
    plan: s?.plan.key ?? null,
  };
}
