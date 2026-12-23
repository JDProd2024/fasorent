/**
 * Données de démonstration (développement, recette, tests web) : comptes et annonces publiées.
 * Refusé en production. Idempotent : relançable sans doublon.
 * Usage : pnpm --filter @fasorent/api db:demo
 */
import * as argon2 from 'argon2';
import { PrismaClient } from '@prisma/client';
import { seed } from './seed';

export const DEMO_PASSWORD = 'demo-fasorent-2027';
export const DEMO_USERS = {
  owner: { phone: '+22670000001', displayName: 'Awa Ouédraogo', city: 'Ouagadougou' },
  renter: { phone: '+22670000002', displayName: 'Issa Sawadogo', city: 'Ouagadougou' },
  pro: { phone: '+22670000003', displayName: 'Faso Événements', city: 'Bobo-Dioulasso' },
  analyst: { phone: '+22670000004', displayName: 'Analyste Démo', city: 'Ouagadougou' },
  moderator: { phone: '+22670000005', displayName: 'Modérateur Démo', city: 'Ouagadougou' },
} as const;

const LISTINGS: {
  owner: keyof typeof DEMO_USERS;
  category: string;
  title: string;
  description: string;
  price: number;
  unit: 'HOUR' | 'DAY';
  deposit: number;
  city: string;
  lat: number;
  lng: number;
  units: number;
  mode: 'INSTANT' | 'REQUEST';
}[] = [
  {
    owner: 'owner',
    category: 'tentes-chapiteaux',
    title: 'Bâche de réception 10 x 20 m',
    description: 'Bâche blanche avec structure métallique, montage inclus dans Ouagadougou.',
    price: 35_000,
    unit: 'DAY',
    deposit: 50_000,
    city: 'Ouagadougou',
    lat: 12.3714,
    lng: -1.5197,
    units: 3,
    mode: 'INSTANT',
  },
  {
    owner: 'owner',
    category: 'mobilier-reception',
    title: 'Lot de 100 chaises plastiques',
    description: 'Chaises blanches empilables, livrées propres. Idéal mariages et baptêmes.',
    price: 10_000,
    unit: 'DAY',
    deposit: 20_000,
    city: 'Ouagadougou',
    lat: 12.3567,
    lng: -1.5353,
    units: 5,
    mode: 'INSTANT',
  },
  {
    owner: 'owner',
    category: 'sonorisation-eclairage',
    title: 'Sonorisation complète 2 x 1000 W',
    description: 'Deux enceintes, table de mixage, deux micros sans fil. Technicien sur demande.',
    price: 40_000,
    unit: 'DAY',
    deposit: 100_000,
    city: 'Ouagadougou',
    lat: 12.3801,
    lng: -1.4983,
    units: 2,
    mode: 'REQUEST',
  },
  {
    owner: 'owner',
    category: 'cameras-photo',
    title: 'Appareil photo hybride avec objectif 24-70',
    description: 'Boîtier plein format, deux batteries, carte 128 Go, sac de transport.',
    price: 15_000,
    unit: 'DAY',
    deposit: 150_000,
    city: 'Ouagadougou',
    lat: 12.3641,
    lng: -1.5329,
    units: 1,
    mode: 'REQUEST',
  },
  {
    owner: 'pro',
    category: 'tentes-chapiteaux',
    title: 'Chapiteau 200 places',
    description: 'Chapiteau toile renforcée, éclairage et montage par notre équipe à Bobo-Dioulasso.',
    price: 120_000,
    unit: 'DAY',
    deposit: 200_000,
    city: 'Bobo-Dioulasso',
    lat: 11.1771,
    lng: -4.2979,
    units: 2,
    mode: 'REQUEST',
  },
  {
    owner: 'pro',
    category: 'mobilier-reception',
    title: 'Tables rondes et nappes (lot de 20)',
    description: 'Tables de 8 personnes avec nappes blanches ou dorées.',
    price: 25_000,
    unit: 'DAY',
    deposit: 40_000,
    city: 'Bobo-Dioulasso',
    lat: 11.1649,
    lng: -4.3051,
    units: 4,
    mode: 'INSTANT',
  },
  {
    owner: 'pro',
    category: 'sonorisation-eclairage',
    title: 'Éclairage scène LED',
    description: 'Projecteurs LED, lyres et console DMX pour concerts et soirées.',
    price: 30_000,
    unit: 'DAY',
    deposit: 80_000,
    city: 'Bobo-Dioulasso',
    lat: 11.1802,
    lng: -4.2893,
    units: 2,
    mode: 'INSTANT',
  },
  {
    owner: 'owner',
    category: 'sport-loisirs',
    title: 'Tente de camping 4 places',
    description: 'Tente légère, tapis de sol et lampes solaires.',
    price: 5_000,
    unit: 'DAY',
    deposit: 15_000,
    city: 'Koudougou',
    lat: 12.2526,
    lng: -2.3627,
    units: 3,
    mode: 'INSTANT',
  },
  {
    owner: 'owner',
    category: 'agriculture',
    title: 'Motopompe d’irrigation 5,5 CV',
    description: 'Motopompe essence avec 50 m de tuyau, pour maraîchage.',
    price: 7_500,
    unit: 'DAY',
    deposit: 30_000,
    city: 'Ouahigouya',
    lat: 13.5828,
    lng: -2.4216,
    units: 2,
    mode: 'INSTANT',
  },
  {
    owner: 'pro',
    category: 'maison-electromenager',
    title: 'Réfrigérateur de réception 400 L',
    description: 'Réfrigérateur vitré pour boissons, livré et branché.',
    price: 12_000,
    unit: 'DAY',
    deposit: 60_000,
    city: 'Bobo-Dioulasso',
    lat: 11.1712,
    lng: -4.2934,
    units: 2,
    mode: 'INSTANT',
  },
  {
    owner: 'owner',
    category: 'informatique-technologie',
    title: 'Vidéoprojecteur et écran 3 m',
    description: 'Vidéoprojecteur Full HD, écran sur pied, câbles HDMI.',
    price: 2_500,
    unit: 'HOUR',
    deposit: 50_000,
    city: 'Ouagadougou',
    lat: 12.3699,
    lng: -1.5274,
    units: 1,
    mode: 'INSTANT',
  },
  {
    owner: 'owner',
    category: 'nettoyage-pro',
    title: 'Nettoyeur haute pression',
    description: 'Nettoyeur 150 bars, rallonge 20 m, idéal cours et véhicules.',
    price: 6_000,
    unit: 'DAY',
    deposit: 25_000,
    city: 'Ouagadougou',
    lat: 12.3478,
    lng: -1.5102,
    units: 1,
    mode: 'INSTANT',
  },
];

export async function demoSeed(prisma: PrismaClient): Promise<{ users: number; listings: number }> {
  if (process.env.NODE_ENV === 'production' || process.env.APP_ENV === 'production')
    throw new Error('Données de démonstration refusées en production');
  await seed(prisma);
  const hash = await argon2.hash(DEMO_PASSWORD, {
    type: argon2.argon2id,
    memoryCost: 19_456,
    timeCost: 2,
    parallelism: 1,
  });
  const ids: Record<string, string> = {};
  for (const [k, u] of Object.entries(DEMO_USERS)) {
    const row = await prisma.user.upsert({
      where: { phone: u.phone },
      update: {},
      create: {
        phone: u.phone,
        passwordHash: hash,
        phoneVerifiedAt: new Date(),
        countryCode: 'BF',
        userProfile: { create: { displayName: u.displayName, city: u.city } },
      },
    });
    ids[k] = row.id;
  }
  for (const [k, role] of [
    ['analyst', 'analyst'],
    ['moderator', 'moderator'],
  ] as const) {
    const r = await prisma.role.findUniqueOrThrow({ where: { key: role } });
    await prisma.userRole.upsert({
      where: { userId_roleId: { userId: ids[k]!, roleId: r.id } },
      update: {},
      create: { userId: ids[k]!, roleId: r.id },
    });
  }
  // A-21 : les propriétaires de démonstration ont une identité vérifiée (revue fictive).
  for (const k of ['owner', 'pro'] as const) {
    const exists = await prisma.verification.findFirst({
      where: { userId: ids[k]!, kind: 'IDENTITY', status: 'VERIFIED' },
    });
    if (!exists)
      await prisma.verification.create({
        data: {
          userId: ids[k]!,
          kind: 'IDENTITY',
          status: 'VERIFIED',
          decidedAt: new Date(),
          reason: 'Données de démonstration',
        },
      });
  }
  let created = 0;
  for (const l of LISTINGS) {
    const cat = await prisma.category.findUnique({ where: { slug: l.category } });
    if (!cat) continue;
    if (await prisma.listing.findFirst({ where: { title: l.title, ownerUserId: ids[l.owner]! } })) continue;
    await prisma.listing.create({
      data: {
        ownerUserId: ids[l.owner]!,
        categoryId: cat.id,
        title: l.title,
        description: l.description,
        status: 'PUBLISHED',
        publishedAt: new Date(Date.now() - created * 3_600_000),
        bookingMode: l.mode,
        countryCode: 'BF',
        currency: 'XOF',
        basePriceAmount: BigInt(l.price),
        basePriceUnit: l.unit,
        depositAmount: BigInt(l.deposit),
        city: l.city,
        latitude: l.lat,
        longitude: l.lng,
        assets: {
          create: Array.from({ length: l.units }, (_, i) => ({
            inventoryNumber: `D-${String(i + 1).padStart(3, '0')}`,
          })),
        },
      },
    });
    created++;
  }
  return { users: Object.keys(ids).length, listings: created };
}

/**
 * Compte d'équipe neuf, pour les tests de bout en bout du back-office (MFA non activé, rôle donné).
 * Refusé en production comme le reste des données de démonstration.
 */
export async function demoStaff(prisma: PrismaClient, role: string): Promise<{ phone: string }> {
  if (process.env.NODE_ENV === 'production' || process.env.APP_ENV === 'production')
    throw new Error('Données de démonstration refusées en production');
  const r = await prisma.role.findUniqueOrThrow({ where: { key: role } });
  const phone = `+2267${String(Math.floor(Math.random() * 1e7)).padStart(7, '0')}`;
  const hash = await argon2.hash(DEMO_PASSWORD, {
    type: argon2.argon2id,
    memoryCost: 19_456,
    timeCost: 2,
    parallelism: 1,
  });
  await prisma.user.create({
    data: {
      phone,
      passwordHash: hash,
      phoneVerifiedAt: new Date(),
      countryCode: 'BF',
      userProfile: { create: { displayName: `Équipe ${role}`, city: 'Ouagadougou' } },
      userRoles: { create: { roleId: r.id } },
    },
  });
  return { phone };
}

/**
 * Litige de démonstration ouvert par le locataire sur une location terminée (paiement direct, sans caution),
 * pour les tests de bout en bout du back-office. Refusé en production.
 */
export async function demoDispute(prisma: PrismaClient): Promise<{ disputeId: string; reference: string }> {
  if (process.env.NODE_ENV === 'production' || process.env.APP_ENV === 'production')
    throw new Error('Données de démonstration refusées en production');
  const owner = await prisma.user.findUniqueOrThrow({ where: { phone: DEMO_USERS.owner.phone } });
  const renter = await prisma.user.findUniqueOrThrow({ where: { phone: DEMO_USERS.renter.phone } });
  const listing = await prisma.listing.findFirstOrThrow({
    where: { ownerUserId: owner.id, status: 'PUBLISHED' },
  });
  const day = 86_400_000;
  const reference = `LT${Math.random().toString(36).slice(2, 8).toUpperCase()}`;
  const amount = 15_000n;
  const booking = await prisma.booking.create({
    data: {
      reference,
      renterUserId: renter.id,
      ownerUserId: owner.id,
      status: 'DISPUTED',
      mode: 'INSTANT',
      paymentMethod: 'DIRECT',
      countryCode: 'BF',
      currency: 'XOF',
      startsAt: new Date(Date.now() - 4 * day),
      endsAt: new Date(Date.now() - 3 * day),
      subtotalAmount: amount,
      totalAmount: amount,
      priceBreakdown: { demo: true },
      confirmedAt: new Date(Date.now() - 5 * day),
      startedAt: new Date(Date.now() - 4 * day),
      returnedAt: new Date(Date.now() - 3 * day),
      bookingItems: {
        create: { listingId: listing.id, unitPriceAmount: amount, priceUnit: 'DAY', lineAmount: amount },
      },
    },
  });
  const dispute = await prisma.dispute.create({
    data: {
      bookingId: booking.id,
      openedById: renter.id,
      type: 'not_as_described',
      description:
        'Le matériel remis ne correspondait pas à l’annonce : puissance inférieure, tuyaux manquants.',
      disputeMessages: {
        create: {
          authorUserId: owner.id,
          body: 'Les tuyaux étaient dans le coffre, le locataire ne les a pas vus.',
        },
      },
    },
  });
  return { disputeId: dispute.id, reference };
}

const staffArg = process.argv.find((a) => a.startsWith('--staff='));
if (require.main === module && process.argv.includes('--dispute')) {
  const prisma = new PrismaClient();
  demoDispute(prisma)
    .then((r) => process.stdout.write(`${JSON.stringify(r)}\n`))
    .catch((e) => {
      process.stderr.write(`${String(e)}\n`);
      process.exitCode = 1;
    })
    .finally(() => prisma.$disconnect());
} else if (require.main === module && staffArg) {
  const prisma = new PrismaClient();
  demoStaff(prisma, staffArg.slice('--staff='.length))
    .then((r) => process.stdout.write(`${JSON.stringify(r)}\n`))
    .catch((e) => {
      process.stderr.write(`${String(e)}\n`);
      process.exitCode = 1;
    })
    .finally(() => prisma.$disconnect());
} else if (require.main === module) {
  const prisma = new PrismaClient();
  demoSeed(prisma)
    .then((r) =>
      process.stdout
        .write(`Démo : ${r.users} comptes (mot de passe ${DEMO_PASSWORD}), ${r.listings} annonces créées
`),
    )
    .catch((e) => {
      process.stderr.write(`${String(e)}\n`);
      process.exitCode = 1;
    })
    .finally(() => prisma.$disconnect());
}
