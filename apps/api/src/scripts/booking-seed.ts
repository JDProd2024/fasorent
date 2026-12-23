import { PrismaClient } from '@prisma/client';
import {
  DEFAULT_CANCELLATION_POLICIES,
  DEFAULT_OWNER_COMMISSION_BPS,
  DEFAULT_RENTER_KYC_THRESHOLD,
  DEFAULT_RENTER_SERVICE_FEE_BPS,
  SETTING_RENTER_KYC_THRESHOLD,
  SYSTEM_USER_ID,
} from '@fasorent/types';
import { DEFAULT_CONTRACT_BODY, DEFAULT_CONTRACT_KEY } from '../contracts/contracts.service';

/**
 * Données de référence du lot 3, créées seulement si elles manquent (jamais écrasées) :
 * compte système, politiques d'annulation v1 (A-11), commissions par défaut (§18.1, A-15),
 * seuil KYC locataire (A-21) et modèle de contrat non validé (§7.1).
 */
export async function seedBookingReference(prisma: PrismaClient): Promise<void> {
  await prisma.user.upsert({
    where: { id: SYSTEM_USER_ID },
    update: {},
    create: {
      id: SYSTEM_USER_ID,
      phone: '+22600000000',
      passwordHash: '!', // aucun mot de passe ne correspond : compte non connectable
      status: 'SUSPENDED',
      countryCode: 'BF',
    },
  });

  for (const [key, def] of Object.entries(DEFAULT_CANCELLATION_POLICIES)) {
    const policy = await prisma.cancellationPolicy.upsert({
      where: { key },
      update: {},
      create: { key, name: def.name },
    });
    const has = await prisma.cancellationPolicyVersion.count({ where: { policyId: policy.id } });
    if (!has)
      await prisma.cancellationPolicyVersion.create({
        data: {
          policyId: policy.id,
          version: 1,
          rules: def.rules as object,
          effectiveFrom: new Date('2026-01-01T00:00:00Z'),
          createdById: SYSTEM_USER_ID,
        },
      });
  }

  for (const [payer, rateBps] of [
    ['OWNER', DEFAULT_OWNER_COMMISSION_BPS],
    ['RENTER', DEFAULT_RENTER_SERVICE_FEE_BPS],
  ] as const) {
    const has = await prisma.commissionRule.count({ where: { countryCode: 'BF', categoryId: null, payer } });
    if (!has)
      await prisma.commissionRule.create({
        data: {
          countryCode: 'BF',
          payer,
          rateBps,
          currency: 'XOF',
          effectiveFrom: new Date('2026-01-01T00:00:00Z'),
          createdById: SYSTEM_USER_ID,
        },
      });
  }

  if (
    !(await prisma.systemSetting.findFirst({
      where: { key: SETTING_RENTER_KYC_THRESHOLD, countryCode: 'BF' },
    }))
  )
    await prisma.systemSetting.create({
      data: { key: SETTING_RENTER_KYC_THRESHOLD, countryCode: 'BF', value: DEFAULT_RENTER_KYC_THRESHOLD },
    });

  // Prestataire simulé (A-13) : actif seulement hors production, l'API refusant « sandbox » en production.
  await prisma.paymentProvider.upsert({
    where: { key: 'sandbox' },
    update: {},
    create: {
      key: 'sandbox',
      name: 'Prestataire simulé',
      kind: 'AGGREGATOR',
      countryCode: 'BF',
      environment: 'SANDBOX',
      isActive: true,
    },
  });

  // Offres professionnelles prépayées (A-20) : prix proposés, à valider par le commanditaire.
  for (const plan of [
    {
      key: 'pro-mensuel',
      name: 'Pro mensuel',
      priceAmount: 15_000n,
      period: 'MONTH' as const,
      limits: { listings: 200, members: 10, agencies: 5 },
    },
    {
      key: 'pro-annuel',
      name: 'Pro annuel',
      priceAmount: 150_000n,
      period: 'YEAR' as const,
      limits: { listings: 200, members: 10, agencies: 5 },
    },
    {
      key: 'agence-mensuel',
      name: 'Agence mensuel',
      priceAmount: 40_000n,
      period: 'MONTH' as const,
      limits: { listings: 2_000, members: 50, agencies: 30 },
    },
  ])
    await prisma.subscriptionPlan.upsert({
      where: { key: plan.key },
      update: {},
      create: { ...plan, countryCode: 'BF', currency: 'XOF' },
    });

  if (!(await prisma.contractTemplate.count({ where: { key: DEFAULT_CONTRACT_KEY } })))
    await prisma.contractTemplate.create({
      data: { key: DEFAULT_CONTRACT_KEY, locale: 'fr', version: 1, body: DEFAULT_CONTRACT_BODY },
    });
}
