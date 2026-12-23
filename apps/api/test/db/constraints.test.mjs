// Tests des garanties portées par la base (migration constraints).
// Lancement : DATABASE_URL=<base de test migrée> node --test test/db/
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { PrismaClient } from '@prisma/client';

const db = new PrismaClient();
const fx = {};

// Codes d'erreur PostgreSQL attendus
const EXCLUSION = '23P01';
const CHECK = '23514';
const FORBIDDEN = '42501';

async function pgError(promise) {
  try {
    await promise;
  } catch (e) {
    const m = String(e.message);
    for (const code of [EXCLUSION, CHECK, FORBIDDEN]) if (m.includes(code)) return code;
    // Prisma n'expose pas toujours le SQLSTATE : on reconnaît le message
    if (/no_overlap|conflicting key value violates exclusion/.test(m)) return EXCLUSION;
    if (/check constraint|_chk|ledger: /.test(m)) return CHECK;
    if (/ajout seul|modifiable|suppression interdite/.test(m)) return FORBIDDEN;
    throw e;
  }
  return null;
}

const t0 = new Date('2027-01-10T08:00:00Z');
const h = (n) => new Date(t0.getTime() + n * 3600_000);

before(async () => {
  await db.currency.upsert({
    where: { code: 'XOF' },
    update: {},
    create: { code: 'XOF', minorUnit: 0, symbol: 'FCFA' },
  });
  await db.currency.upsert({
    where: { code: 'EUR' },
    update: {},
    create: { code: 'EUR', minorUnit: 2, symbol: '€' },
  });
  await db.country.upsert({
    where: { code: 'BF' },
    update: {},
    create: {
      code: 'BF',
      name: 'Burkina Faso',
      currencyCode: 'XOF',
      timezone: 'Africa/Ouagadougou',
      phonePrefix: '+226',
      isActive: true,
    },
  });
  const user = (n) =>
    db.user.create({
      data: { phone: `+22670${Date.now() % 1e6}${n}`, passwordHash: 'x', countryCode: 'BF' },
    });
  fx.owner = await user(1);
  fx.renter = await user(2);
  fx.category = await db.category.create({ data: { slug: `evenementiel-${randomUUID().slice(0, 8)}` } });
  fx.listing = await db.listing.create({
    data: {
      ownerUserId: fx.owner.id,
      categoryId: fx.category.id,
      title: 'Tentes de réception 10 x 20 m',
      description: 'Grande tente blanche pour mariages et baptêmes',
      bookingMode: 'INSTANT',
      countryCode: 'BF',
      currency: 'XOF',
      basePriceAmount: 75000n,
      basePriceUnit: 'DAY',
      city: 'Ouagadougou',
      commune: 'Ouaga 2000',
      latitude: '12.3241',
      longitude: '-1.5137',
    },
  });
  fx.asset = await db.asset.create({ data: { listingId: fx.listing.id, inventoryNumber: 'T-001' } });
  fx.booking = await db.booking.create({
    data: {
      reference: `T${randomUUID().slice(0, 7)}`,
      renterUserId: fx.renter.id,
      ownerUserId: fx.owner.id,
      mode: 'INSTANT',
      paymentMethod: 'PLATFORM',
      countryCode: 'BF',
      currency: 'XOF',
      startsAt: h(0),
      endsAt: h(24),
      subtotalAmount: 75000n,
      totalAmount: 75000n,
      priceBreakdown: {},
      bookingItems: {
        create: { listingId: fx.listing.id, unitPriceAmount: 75000n, priceUnit: 'DAY', lineAmount: 75000n },
      },
    },
    include: { bookingItems: true },
  });
  fx.item = fx.booking.bookingItems[0];
});

after(async () => db.$disconnect());

const occupy = (startsAt, endsAt, extra = {}) =>
  db.assetOccupancy.create({
    data: { assetId: fx.asset.id, startsAt, endsAt, source: 'BOOKING', bookingItemId: fx.item.id, ...extra },
  });

test('REC-006 : 20 réservations concurrentes sur la même unité, une seule passe', async () => {
  const start = h(100);
  const results = await Promise.allSettled(
    Array.from({ length: 20 }, (_, i) =>
      db.$transaction(async (tx) =>
        tx.assetOccupancy.create({
          data: {
            assetId: fx.asset.id,
            startsAt: new Date(start.getTime() + i * 60_000),
            endsAt: h(124),
            source: 'BOOKING',
            bookingItemId: fx.item.id,
          },
        }),
      ),
    ),
  );
  const ok = results.filter((r) => r.status === 'fulfilled').length;
  assert.equal(ok, 1, `attendu 1 succès, obtenu ${ok}`);
  for (const r of results.filter((r) => r.status === 'rejected')) {
    assert.equal(await pgError(Promise.reject(r.reason)), EXCLUSION);
  }
});

test('périodes contiguës acceptées (fin exclue), chevauchement refusé', async () => {
  await occupy(h(200), h(210));
  await occupy(h(210), h(220)); // commence à la fin de la précédente
  assert.equal(await pgError(occupy(h(209), h(211))), EXCLUSION);
});

test("une occupation libérée (HOLD expiré) ne bloque plus l'unité", async () => {
  const hold = await occupy(h(300), h(310), { source: 'HOLD', expiresAt: h(299) });
  assert.equal(await pgError(occupy(h(305), h(315))), EXCLUSION);
  await db.assetOccupancy.update({ where: { id: hold.id }, data: { releasedAt: new Date() } });
  await occupy(h(305), h(315));
});

test('période invalide et source incohérente refusées', async () => {
  assert.equal(await pgError(occupy(h(400), h(400))), CHECK);
  assert.equal(await pgError(occupy(h(410), h(420), { source: 'HOLD' })), CHECK); // HOLD sans expiresAt
});

async function accounts(currencyB = 'XOF') {
  const sfx = randomUUID().slice(0, 8);
  const a = await db.ledgerAccount.create({
    data: { code: `psp:${sfx}`, name: 'Prestataire à recevoir', type: 'ASSET', currency: 'XOF' },
  });
  const b = await db.ledgerAccount.create({
    data: { code: `owner:${sfx}`, name: 'Dû propriétaire', type: 'LIABILITY', currency: currencyB },
  });
  return [a, b];
}
const entry = (d, c, extra = {}) =>
  db.ledgerEntry.create({
    data: {
      journalRef: 'J1',
      debitAccountId: d.id,
      creditAccountId: c.id,
      amount: 75000n,
      currency: 'XOF',
      origin: 'PAYMENT',
      occurredAt: new Date(),
      ...extra,
    },
  });

test('REC-011 : écritures immuables, corrigées par contre-écriture exacte', async () => {
  const [a, b] = await accounts();
  const e = await entry(a, b);
  assert.equal(
    await pgError(db.ledgerEntry.update({ where: { id: e.id }, data: { amount: 1n } })),
    FORBIDDEN,
  );
  assert.equal(await pgError(db.ledgerEntry.delete({ where: { id: e.id } })), FORBIDDEN);
  // contre-écriture inexacte (montant différent) refusée, exacte acceptée
  assert.equal(
    await pgError(entry(b, a, { origin: 'REVERSAL', reversesEntryId: e.id, amount: 70000n })),
    CHECK,
  );
  await entry(b, a, { origin: 'REVERSAL', reversesEntryId: e.id });
});

test("REC-011 : devise de l'écriture identique à celle des deux comptes, montant > 0", async () => {
  const [a, b] = await accounts('EUR');
  assert.equal(await pgError(entry(a, b)), CHECK);
  const [c, d] = await accounts();
  assert.equal(await pgError(entry(c, d, { amount: 0n })), CHECK);
  assert.equal(await pgError(entry(c, c)), CHECK);
});

test('REC-010 : une règle de commission ne se modifie pas, elle se clôt', async () => {
  const rule = await db.commissionRule.create({
    data: {
      countryCode: 'BF',
      categoryId: fx.category.id,
      payer: 'OWNER',
      rateBps: 1000,
      currency: 'XOF',
      effectiveFrom: h(-1000),
      createdById: fx.owner.id,
    },
  });
  assert.equal(
    await pgError(db.commissionRule.update({ where: { id: rule.id }, data: { rateBps: 1200 } })),
    FORBIDDEN,
  );
  assert.equal(await pgError(db.commissionRule.delete({ where: { id: rule.id } })), FORBIDDEN);
  await db.commissionRule.update({ where: { id: rule.id }, data: { effectiveTo: h(0) } });
  assert.equal(
    await pgError(
      db.commissionRule.create({
        data: {
          countryCode: 'BF',
          payer: 'OWNER',
          rateBps: 12000,
          currency: 'XOF',
          effectiveFrom: h(0),
          createdById: fx.owner.id,
        },
      }),
    ),
    CHECK,
  ); // 120 % refusé
});

test('§6.1 : un paiement direct ne passe jamais par un prestataire', async () => {
  const p = await db.paymentProvider.create({
    data: {
      key: `om-${randomUUID().slice(0, 6)}`,
      name: 'Sandbox',
      kind: 'MOBILE_MONEY',
      countryCode: 'BF',
      environment: 'SANDBOX',
    },
  });
  const base = {
    purpose: 'BOOKING',
    amount: 75000n,
    currency: 'XOF',
    bookingId: fx.booking.id,
    payerUserId: fx.renter.id,
  };
  assert.equal(
    await pgError(
      db.paymentTransaction.create({
        data: { ...base, method: 'DIRECT', providerId: p.id, idempotencyKey: randomUUID() },
      }),
    ),
    CHECK,
  );
  assert.equal(
    await pgError(
      db.paymentTransaction.create({ data: { ...base, method: 'PLATFORM', idempotencyKey: randomUUID() } }),
    ),
    CHECK,
  );
  await db.paymentTransaction.create({ data: { ...base, method: 'DIRECT', idempotencyKey: randomUUID() } });
});

test('§4.1 : recherche plein texte (accents, pluriel) et géolocalisation générées par la base', async () => {
  const rows = await db.$queryRaw`
    SELECT id, ST_DWithin(location, ST_MakePoint(-1.52, 12.33)::geography, 5000) AS near
    FROM listings WHERE "searchVector" @@ websearch_to_tsquery('fasorent_fr', 'tente reception') AND id = ${fx.listing.id}::uuid`;
  assert.equal(rows.length, 1);
  assert.equal(rows[0].near, true);
});
