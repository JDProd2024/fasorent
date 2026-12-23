/**
 * Lot 3 — location.
 * REC-006 : disponibilité et absence de double réservation (concurrence, maintenance, blocage expiré).
 * REC-007 : prix calculé par le serveur et détaillé.
 * REC-008 : cycle de réservation, modes, annulation versionnée, prolongation.
 * REC-013 : contrat généré, signé par OTP, empreinte vérifiée.
 * REC-014 : constats de remise et de restitution.
 * REC-015 : livraison (propriétaire et partenaire) avec preuve.
 */
import { SYSTEM_USER_ID } from '@fasorent/types';
import { JobsService } from '../../src/bookings/jobs.service';
import { API, bearer, closeApp, createApp, Ctx, grantRole, signUp, TestUser } from './helpers';
import { verifyIdentity } from './catalog-helpers';
import {
  book,
  day,
  key,
  publishedListing,
  signContract,
  testCategory,
  uploadEvidence,
} from './booking-helpers';

let ctx: Ctx;
let owner: TestUser;
let renter: TestUser;
let other: TestUser;
let cat: string;
let catNoDirect: string;

beforeAll(async () => {
  ctx = await createApp();
  owner = await signUp(ctx, 'Propriétaire Résa');
  renter = await signUp(ctx, 'Locataire Résa');
  other = await signUp(ctx, 'Autre Locataire');
  cat = await testCategory(ctx);
  catNoDirect = await testCategory(ctx, { allowDirectPayment: false });
});

afterAll(() => closeApp(ctx));

const period = (from: number, to: number) => ({ startsAt: day(from), endsAt: day(to) });

describe('REC-007 · prix calculé par le serveur', () => {
  it('détaille le prix, ignore tout montant client et applique saison et remise', async () => {
    const id = await publishedListing(ctx, owner, cat, { price: 10_000, deposit: 25_000 });
    await ctx.http
      .post(`${API}/listings/${id}/seasonal-prices`)
      .set(bearer(owner))
      .send({
        name: 'Fête',
        startsOn: day(11).slice(0, 10),
        endsOn: day(11).slice(0, 10),
        unit: 'DAY',
        amount: 15_000,
      })
      .expect(201);
    await ctx.http
      .post(`${API}/listings/${id}/pricing-rules`)
      .set(bearer(owner))
      .send({ kind: 'DEGRESSIVE', unit: 'DAY', minDurationMinutes: 3 * 1440, percentOffBps: 1_000 })
      .expect(201);

    // Un montant envoyé par le client est refusé (liste blanche stricte), jamais utilisé.
    await ctx.http
      .post(`${API}/bookings/quote`)
      .set(bearer(renter))
      .send({ items: [{ listingId: id }], ...period(10, 13), totalAmount: 1 })
      .expect(400);

    const q = await ctx.http
      .post(`${API}/bookings/quote`)
      .set(bearer(renter))
      .send({ items: [{ listingId: id }], ...period(10, 13) })
      .expect(200);
    const b = q.body.breakdown;
    // 10 000 + 15 000 + 10 000 = 35 000, −10 % = 31 500 ; frais de service 5 % = 1 575
    expect(Number(b.subtotal)).toBe(31_500);
    expect(Number(b.serviceFee)).toBe(1_575);
    expect(Number(b.total)).toBe(33_075);
    expect(Number(b.deposit)).toBe(25_000);
    expect(Number(b.ownerCommission)).toBe(3_150);
    const lines = b.items[0].lines as { amount: string }[];
    expect(lines.reduce((s, l) => s + Number(l.amount), 0)).toBe(31_500);
    expect(Number(b.subtotal) + Number(b.delivery.amount) + Number(b.serviceFee) + Number(b.tax)).toBe(
      Number(b.total),
    );
  });
});

describe('REC-006 · disponibilité', () => {
  it('3 unités : 4 réservations simultanées, 3 acceptées et la 4e refusée (EX-12)', async () => {
    const id = await publishedListing(ctx, owner, cat, { units: 3 });
    const renters = [renter, other, await signUp(ctx), await signUp(ctx)];
    const results = await Promise.all(
      renters.map((u) => book(ctx, u, { items: [{ listingId: id }], ...period(20, 22) })),
    );
    const codes = results.map((r) => r.status).sort();
    expect(codes).toEqual([201, 201, 201, 409]);
    expect(results.find((r) => r.status === 409)!.body.error.code).toBe('NOT_AVAILABLE');
    const occupied = await ctx.db.assetOccupancy.findMany({
      where: { asset: { listingId: id }, releasedAt: null },
    });
    expect(new Set(occupied.map((o) => o.assetId)).size).toBe(3);
  });

  it('unité en maintenance non réservable (EX-13) et annonce suspendue non réservable (EX-10)', async () => {
    const id = await publishedListing(ctx, owner, cat);
    const asset = await ctx.db.asset.findFirstOrThrow({ where: { listingId: id } });
    await ctx.http
      .post(`${API}/assets/${asset.id}/maintenance`)
      .set(bearer(owner))
      .send({ ...period(30, 32), description: 'Révision des enceintes' })
      .expect(201);
    const r = await book(ctx, renter, { items: [{ listingId: id }], ...period(31, 33) }).expect(409);
    expect(r.body.error.code).toBe('NOT_AVAILABLE');
    await book(ctx, renter, { items: [{ listingId: id }], ...period(33, 34) }).expect(201);

    await ctx.db.listing.update({ where: { id }, data: { status: 'SUSPENDED' } });
    const s = await book(ctx, other, { items: [{ listingId: id }], ...period(40, 41) }).expect(422);
    expect(s.body.error.code).toBe('LISTING_UNAVAILABLE');
  });

  it('plages d’ouverture et délai de préparation (EX-16)', async () => {
    const id = await publishedListing(ctx, owner, cat, { preparationMinutes: 240 });
    await ctx.http
      .put(`${API}/listings/${id}/availability-rules`)
      .set(bearer(owner))
      .send({ rules: [{ weekdays: [1, 2, 3, 4, 5, 6, 7], startTime: '07:00', endTime: '19:00' }] })
      .expect(200);
    const night = await book(ctx, renter, {
      items: [{ listingId: id }],
      startsAt: day(50, 22),
      endsAt: day(51, 8),
    }).expect(422);
    expect(night.body.error.code).toBe('OUTSIDE_AVAILABILITY');
    await book(ctx, renter, { items: [{ listingId: id }], startsAt: day(50, 8), endsAt: day(51, 8) }).expect(
      201,
    );
    // Fin à 08:00 + 4 h de préparation : une location qui commence à 10:00 le même jour est refusée.
    await book(ctx, other, { items: [{ listingId: id }], startsAt: day(51, 10), endsAt: day(52, 10) }).expect(
      409,
    );
    await book(ctx, other, { items: [{ listingId: id }], startsAt: day(51, 12), endsAt: day(52, 12) }).expect(
      201,
    );
  });

  it('blocage temporaire expiré : réservation expirée et unité libérée (EX-18)', async () => {
    const id = await publishedListing(ctx, owner, cat);
    const first = await book(ctx, renter, { items: [{ listingId: id }], ...period(60, 61) }).expect(201);
    expect(first.body.status).toBe('AWAITING_PAYMENT');
    await book(ctx, other, { items: [{ listingId: id }], ...period(60, 61) }).expect(409);

    await ctx.db.booking.update({
      where: { id: first.body.id },
      data: { paymentDeadline: new Date(Date.now() - 1000) },
    });
    const r = await ctx.app.get(JobsService).tick();
    expect(r.expired).toBeGreaterThanOrEqual(1);
    const expired = await ctx.http.get(`${API}/bookings/${first.body.id}`).set(bearer(renter)).expect(200);
    expect(expired.body.status).toBe('EXPIRED');
    await book(ctx, other, { items: [{ listingId: id }], ...period(60, 61) }).expect(201);
  });

  it('même clé d’idempotence : une seule réservation ; autre requête avec la même clé refusée', async () => {
    const id = await publishedListing(ctx, owner, cat, { units: 2 });
    const k = key();
    const body = { items: [{ listingId: id }], ...period(70, 71) };
    const a = await book(ctx, renter, body, k).expect(201);
    const b = await book(ctx, renter, body, k).expect(201);
    expect(b.body.id).toBe(a.body.id);
    expect(await ctx.db.booking.count({ where: { bookingItems: { some: { listingId: id } } } })).toBe(1);
    const c = await book(ctx, renter, { ...body, ...period(72, 73) }, k).expect(422);
    expect(c.body.error.code).toBe('IDEMPOTENCY_MISMATCH');
    await ctx.http.post(`${API}/bookings`).set(bearer(renter)).send(body).expect(400);
  });
});

describe('REC-008 · cycle et modes', () => {
  it('mode sur demande : acceptation par le propriétaire seul, transitions interdites refusées', async () => {
    const id = await publishedListing(ctx, owner, cat, { bookingMode: 'REQUEST' });
    const b = await book(ctx, renter, { items: [{ listingId: id }], ...period(80, 82) }).expect(201);
    expect(b.body.status).toBe('PENDING_OWNER');
    expect(b.body.owner.phone).toBeNull(); // A-23 : numéro masqué avant confirmation

    await ctx.http.post(`${API}/bookings/${b.body.id}/accept`).set(bearer(renter)).expect(403);
    await ctx.http.get(`${API}/bookings/${b.body.id}`).set(bearer(other)).expect(404);
    const acc = await ctx.http.post(`${API}/bookings/${b.body.id}/accept`).set(bearer(owner)).expect(200);
    expect(acc.body.status).toBe('AWAITING_PAYMENT');
    const again = await ctx.http
      .post(`${API}/bookings/${b.body.id}/reject`)
      .set(bearer(owner))
      .send({})
      .expect(409);
    expect(again.body.error.code).toBe('INVALID_TRANSITION');
    const events = acc.body.bookingEvents.map((e: { toStatus: string }) => e.toStatus);
    expect(events).toEqual(['PENDING_OWNER', 'AWAITING_PAYMENT']);
  });

  it('refus par le propriétaire libère les unités ; mode vérifié exige l’identité', async () => {
    const id = await publishedListing(ctx, owner, cat, { bookingMode: 'REQUEST' });
    const b = await book(ctx, renter, { items: [{ listingId: id }], ...period(84, 85) }).expect(201);
    await ctx.http
      .post(`${API}/bookings/${b.body.id}/reject`)
      .set(bearer(owner))
      .send({ reason: 'Indisponible' })
      .expect(200);
    await book(ctx, other, { items: [{ listingId: id }], ...period(84, 85) }).expect(201);

    const v = await publishedListing(ctx, owner, cat, { bookingMode: 'VERIFIED' });
    const u = await signUp(ctx);
    const denied = await book(ctx, u, { items: [{ listingId: v }], ...period(86, 87) }).expect(403);
    expect(denied.body.error.code).toBe('IDENTITY_REQUIRED');
    await verifyIdentity(ctx, u.id);
    const ok = await book(ctx, u, { items: [{ listingId: v }], ...period(86, 87) }).expect(201);
    expect(ok.body.status).toBe('PENDING_OWNER');
  });

  it('on ne loue pas ses propres annonces ; paiement direct limité aux catégories autorisées', async () => {
    const id = await publishedListing(ctx, owner, catNoDirect);
    expect(
      (await book(ctx, owner, { items: [{ listingId: id }], ...period(88, 89) }).expect(422)).body.error.code,
    ).toBe('SELF_BOOKING');
    const d = await book(ctx, renter, {
      items: [{ listingId: id }],
      ...period(88, 89),
      paymentMethod: 'DIRECT',
    }).expect(422);
    expect(d.body.error.code).toBe('PAYMENT_NOT_ALLOWED');
  });

  it('annulation selon la version de politique acceptée, même après changement (EX-24)', async () => {
    // Politique propre au test : v1 = 100 % à 120 h, 50 % à 24 h, 0 % ensuite.
    const policy = await ctx.db.cancellationPolicy.create({
      data: {
        key: `test-${key()}`,
        name: 'Modérée (test)',
        cancellationPolicyVersions: {
          create: {
            version: 1,
            rules: {
              tiers: [
                { minHoursBefore: 120, refundBps: 10_000 },
                { minHoursBefore: 24, refundBps: 5_000 },
                { minHoursBefore: 0, refundBps: 0 },
              ],
              serviceFeeRefundable: false,
            },
            effectiveFrom: new Date(Date.now() - 86_400_000),
            createdById: SYSTEM_USER_ID,
          },
        },
      },
    });
    const id = await publishedListing(ctx, owner, cat, { policyKey: policy.key, price: 20_000 });
    // Début dans 2 jours : palier « 24 h avant » de la v1 → 50 % du sous-total.
    const b = await book(ctx, renter, {
      items: [{ listingId: id }],
      ...period(2, 4),
      paymentMethod: 'DIRECT',
    }).expect(201);
    expect(b.body.status).toBe('CONFIRMED');
    await ctx.db.cancellationPolicyVersion.create({
      data: {
        policyId: policy.id,
        version: 2,
        rules: { tiers: [{ minHoursBefore: 0, refundBps: 0 }], serviceFeeRefundable: false },
        effectiveFrom: new Date(),
        createdById: SYSTEM_USER_ID,
      },
    });
    const c = await ctx.http
      .post(`${API}/bookings/${b.body.id}/cancel`)
      .set(bearer(renter))
      .send({})
      .expect(200);
    expect(c.body.status).toBe('CANCELLED');
    expect(c.body.cancellation.refundAmount).toBe(20_000); // 50 % de 40 000, paiement direct : pas de frais de service
    expect(c.body.cancellation.policyVersionId).toBe(b.body.cancellationPolicyVersionId);
    const r = await book(ctx, other, {
      items: [{ listingId: id }],
      ...period(2, 4),
      paymentMethod: 'DIRECT',
    }).expect(201);
    expect(r.body.cancellationPolicyVersionId).not.toBe(b.body.cancellationPolicyVersionId);
    await ctx.http.post(`${API}/bookings/${r.body.id}/cancel`).set(bearer(owner)).send({}).expect(200);
  });

  it('prolongation : montant recalculé, conflit refusé (EX-25)', async () => {
    const id = await publishedListing(ctx, owner, cat, { price: 10_000 });
    const a = await book(ctx, renter, {
      items: [{ listingId: id }],
      ...period(90, 92),
      paymentMethod: 'DIRECT',
    }).expect(201);
    await book(ctx, other, { items: [{ listingId: id }], ...period(94, 95), paymentMethod: 'DIRECT' }).expect(
      201,
    );
    const clash = await ctx.http
      .post(`${API}/bookings/${a.body.id}/extensions`)
      .set(bearer(renter))
      .send({ newEndsAt: day(95) })
      .expect(409);
    expect(clash.body.error.code).toBe('NOT_AVAILABLE');
    const ext = await ctx.http
      .post(`${API}/bookings/${a.body.id}/extensions`)
      .set(bearer(renter))
      .send({ newEndsAt: day(93) })
      .expect(201);
    expect(ext.body.extraAmount).toBe(10_000);
    const done = await ctx.http
      .post(`${API}/bookings/${a.body.id}/extensions/${ext.body.id}/accept`)
      .set(bearer(owner))
      .expect(200);
    expect(done.body.endsAt).toBe(day(93));
    expect(done.body.subtotalAmount).toBe(30_000);
  });
});

describe('REC-013 / REC-014 · contrat, remise et restitution', () => {
  it('contrat signé par OTP, constats validés, retard facturé', async () => {
    const id = await publishedListing(ctx, owner, cat, { price: 10_000, deposit: 50_000 });
    const b = await book(ctx, renter, {
      items: [{ listingId: id }],
      // Demain : un créneau « aujourd'hui à 23 h » serait déjà passé si la suite tourne après 23 h UTC.
      startsAt: day(1, 8),
      endsAt: day(2, 8),
      paymentMethod: 'DIRECT',
    }).expect(201);
    const bid = b.body.id;
    expect(b.body.owner.phone).toBe(owner.phone); // confirmé : numéros visibles

    const c = await ctx.http.get(`${API}/bookings/${bid}/contract`).set(bearer(renter)).expect(200);
    expect(c.body.sha256).toMatch(/^[0-9a-f]{64}$/);
    expect(c.body.templateApproved).toBe(false);
    expect(c.body.fullySigned).toBe(false);
    await ctx.http.get(`${API}/bookings/${bid}/contract`).set(bearer(other)).expect(404);

    const photo = await uploadEvidence(ctx, owner);
    const report = { conditionReport: { 'U-001': 'bon état' }, mediaIds: [photo] };
    const early = await ctx.http
      .post(`${API}/bookings/${bid}/handovers/CHECKOUT`)
      .set(bearer(owner))
      .send(report)
      .expect(409);
    expect(early.body.error.code).toBe('CONTRACT_NOT_READY');

    await ctx.http
      .post(`${API}/bookings/${bid}/contract/sign`)
      .set(bearer(renter))
      .send({ code: '000000' })
      .expect(400);
    await signContract(ctx, renter, bid);
    await signContract(ctx, owner, bid);
    const signed = await ctx.http.get(`${API}/bookings/${bid}/contract`).set(bearer(owner)).expect(200);
    expect(signed.body.fullySigned).toBe(true);
    expect(
      (await ctx.http.get(`${API}/bookings/${bid}/contract/verify`).set(bearer(renter)).expect(200)).body
        .intact,
    ).toBe(true);

    await ctx.http
      .post(`${API}/bookings/${bid}/handovers/CHECKOUT`)
      .set(bearer(owner))
      .send(report)
      .expect(201);
    // Un média appartenant à un autre compte est refusé.
    await ctx.http
      .post(`${API}/bookings/${bid}/handovers/RETURN`)
      .set(bearer(renter))
      .send(report)
      .expect(409);
    await ctx.http.post(`${API}/bookings/${bid}/handovers/CHECKOUT/validate`).set(bearer(owner)).expect(409);
    const started = await ctx.http
      .post(`${API}/bookings/${bid}/handovers/CHECKOUT/validate`)
      .set(bearer(renter))
      .expect(200);
    expect(started.body[0].photos[0].url).toBeTruthy();
    expect((await ctx.http.get(`${API}/bookings/${bid}`).set(bearer(renter))).body.status).toBe('ACTIVE');

    // Restitution 2 jours après la fin prévue : pénalité = 2 × 10 000 (A-12).
    await ctx.db.booking.update({
      where: { id: bid },
      data: {
        startsAt: new Date(Date.now() - 3 * 86_400_000),
        endsAt: new Date(Date.now() - 2 * 86_400_000 + 3600_000),
      },
    });
    const back = await uploadEvidence(ctx, renter);
    await ctx.http
      .post(`${API}/bookings/${bid}/handovers/RETURN`)
      .set(bearer(renter))
      .send({
        conditionReport: { 'U-001': 'rayure légère' },
        damagesDeclared: 'Rayure sur un caisson',
        mediaIds: [back],
      })
      .expect(201);
    await ctx.http.post(`${API}/bookings/${bid}/handovers/RETURN/validate`).set(bearer(owner)).expect(200);
    const final = await ctx.http.get(`${API}/bookings/${bid}`).set(bearer(owner)).expect(200);
    expect(final.body.status).toBe('COMPLETED');
    expect(final.body.latePenaltyAmount).toBe(20_000);
    expect(final.body.handovers).toHaveLength(2);
  });

  it('altération du fichier stocké détectée', async () => {
    const id = await publishedListing(ctx, owner, cat);
    const signer = await signUp(ctx);
    const b = await book(ctx, signer, {
      items: [{ listingId: id }],
      ...period(100, 101),
      paymentMethod: 'DIRECT',
    }).expect(201);
    const v = await ctx.db.contractVersion.findFirstOrThrow({
      where: { contract: { bookingId: b.body.id } },
      include: { media: true },
    });
    const { writeFile } = await import('node:fs/promises');
    const { join } = await import('node:path');
    await writeFile(join(process.env.STORAGE_LOCAL_DIR!, v.media.storageKey), 'altéré');
    expect(
      (await ctx.http.get(`${API}/bookings/${b.body.id}/contract/verify`).set(bearer(signer)).expect(200))
        .body.intact,
    ).toBe(false);
    await ctx.http.post(`${API}/bookings/${b.body.id}/contract/code`).set(bearer(signer)).expect(204);
    const s = await ctx.http
      .post(`${API}/bookings/${b.body.id}/contract/sign`)
      .set(bearer(signer))
      .send({ code: '123456' })
      .expect(409);
    expect(s.body.error.code).toBe('CONTRACT_NOT_READY');
  });
});

describe('REC-015 · livraison', () => {
  it('livraison par le propriétaire avec preuve, réception confirmée par le locataire', async () => {
    const id = await publishedListing(ctx, owner, cat, { ownerDelivery: true });
    const zone = await ctx.http
      .post(`${API}/delivery-zones`)
      .set(bearer(owner))
      .send({ name: 'Ouaga centre', city: 'Ouagadougou', feeAmount: 3_000 })
      .expect(201);
    const zones = await ctx.http.get(`${API}/listings/${id}/delivery-zones`).expect(200);
    expect(zones.body.map((z: { id: string }) => z.id)).toContain(zone.body.id);
    const b = await book(ctx, renter, {
      items: [{ listingId: id }],
      ...period(110, 111),
      paymentMethod: 'DIRECT',
      delivery: { mode: 'OWNER', zoneId: zone.body.id, address: 'Secteur 15, rue 15.32', withReturn: true },
    }).expect(201);
    expect(b.body.deliveryAmount).toBe(6_000);
    const [outbound] = b.body.deliveries.filter((d: { direction: string }) => d.direction === 'outbound');

    await ctx.http
      .patch(`${API}/deliveries/${outbound.id}`)
      .set(bearer(renter))
      .send({ status: 'IN_TRANSIT' })
      .expect(403);
    await ctx.http
      .patch(`${API}/deliveries/${outbound.id}`)
      .set(bearer(owner))
      .send({ status: 'DELIVERED' })
      .expect(422);
    const proof = await uploadEvidence(ctx, owner);
    await ctx.http
      .patch(`${API}/deliveries/${outbound.id}`)
      .set(bearer(owner))
      .send({ status: 'DELIVERED', proofMediaId: proof })
      .expect(200);
    await ctx.http.post(`${API}/deliveries/${outbound.id}/confirm`).set(bearer(owner)).expect(403);
    const rec = await ctx.http
      .post(`${API}/deliveries/${outbound.id}/confirm`)
      .set(bearer(renter))
      .expect(200);
    expect(rec.body.status).toBe('RECEIVED');
  });

  it('livraison par un partenaire (rôle delivery_partner) et retrait sur place', async () => {
    const id = await publishedListing(ctx, owner, cat, { partnerDelivery: true });
    const zone = await ctx.http
      .post(`${API}/delivery-zones`)
      .set(bearer(owner))
      .send({ name: 'Bobo', city: 'Bobo-Dioulasso', feeAmount: 5_000 })
      .expect(201);
    const b = await book(ctx, renter, {
      items: [{ listingId: id }],
      ...period(112, 113),
      paymentMethod: 'DIRECT',
      delivery: { mode: 'PARTNER', zoneId: zone.body.id, address: 'Quartier Sikasso-Cira' },
    }).expect(201);
    const d = b.body.deliveries[0];
    const partner = await signUp(ctx, 'Livreur');
    await ctx.http
      .patch(`${API}/deliveries/${d.id}`)
      .set(bearer(partner))
      .send({ status: 'IN_TRANSIT' })
      .expect(404);
    await grantRole(ctx, partner.id, 'delivery_partner');
    const queue = await ctx.http.get(`${API}/deliveries/partner-queue`).set(bearer(partner)).expect(200);
    expect(queue.body.map((x: { id: string }) => x.id)).toContain(d.id);
    await ctx.http
      .patch(`${API}/deliveries/${d.id}`)
      .set(bearer(partner))
      .send({ status: 'IN_TRANSIT' })
      .expect(200);
    const proof = await uploadEvidence(ctx, partner);
    await ctx.http
      .patch(`${API}/deliveries/${d.id}`)
      .set(bearer(partner))
      .send({ status: 'DELIVERED', proofMediaId: proof })
      .expect(200);
    await ctx.http.post(`${API}/deliveries/${d.id}/confirm`).set(bearer(renter)).expect(200);

    // Retrait sur place : aucune livraison, la remise passe par le constat.
    const p = await book(ctx, other, {
      items: [{ listingId: id }],
      ...period(114, 115),
      paymentMethod: 'DIRECT',
    }).expect(201);
    expect(p.body.deliveries).toHaveLength(0);
  });

  it('calendrier public : unités libres par jour', async () => {
    const id = await publishedListing(ctx, owner, cat, { units: 2 });
    await book(ctx, renter, {
      items: [{ listingId: id }],
      ...period(120, 121),
      paymentMethod: 'DIRECT',
    }).expect(201);
    const r = await ctx.http
      .get(`${API}/listings/${id}/availability`)
      .query({ from: day(119).slice(0, 10), to: day(121).slice(0, 10) })
      .expect(200);
    expect(r.body.days.map((d: { freeUnits: number }) => d.freeUnits)).toEqual([2, 1, 1]);
  });
});
