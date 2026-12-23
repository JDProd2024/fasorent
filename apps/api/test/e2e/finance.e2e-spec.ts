/**
 * Lot 4 — finances (numérotation de l'annexe A).
 * REC-009 : paiement confirmé par le serveur (webhook signé, rejeu idempotent, montant vérifié),
 *           paiement direct avec preuve, remboursements jamais au-delà du payé.
 * REC-010 : commissions par catégorie, versionnées.
 * REC-011 : grand livre en partie double équilibré et immuable, versements et rapprochement.
 * REC-012 : caution suivie à part, jamais en produit.
 */
import { PAYMENT_PROVIDER, SandboxProvider } from '../../src/finance/provider';
import {
  API,
  bearer,
  closeApp,
  createApp,
  Ctx,
  enableMfa,
  grantRole,
  loginWithMfa,
  resetClock,
  signUp,
  TestUser,
} from './helpers';
import { book, day, key, publishedListing, testCategory, uploadEvidence } from './booking-helpers';

let ctx: Ctx;
let sandbox: SandboxProvider;
let owner: TestUser;
let renter: TestUser;
let cat: string;

beforeAll(async () => {
  ctx = await createApp();
  sandbox = ctx.app.get(PAYMENT_PROVIDER);
  owner = await signUp(ctx, 'Propriétaire Finances');
  renter = await signUp(ctx, 'Locataire Finances');
  cat = await testCategory(ctx);
});

afterAll(async () => {
  resetClock();
  await closeApp(ctx);
});

/** Réservation instantanée payable par la plateforme : 2 jours à 10 000 = 20 000 + 5 % de frais = 21 000. */
async function payable(over: { deposit?: number; renterUser?: TestUser; ownerUser?: TestUser } = {}) {
  const o = over.ownerUser ?? owner;
  const r = over.renterUser ?? renter;
  const listingId = await publishedListing(ctx, o, cat, { price: 10_000, deposit: over.deposit ?? 0 });
  const b = await book(ctx, r, {
    items: [{ listingId, quantity: 1 }],
    startsAt: day(20),
    endsAt: day(22),
    paymentMethod: 'PLATFORM',
  }).expect(201);
  expect(b.body.status).toBe('AWAITING_PAYMENT');
  return b.body as { id: string; totalAmount: number };
}

function initiate(u: TestUser, bookingId: string, purpose = 'BOOKING', idem = key()) {
  return ctx.http
    .post(`${API}/bookings/${bookingId}/payments`)
    .set(bearer(u))
    .set('Idempotency-Key', idem)
    .send({ purpose });
}

function webhook(body: Buffer, signature: string) {
  return ctx.http
    .post(`${API}/payments/webhooks/sandbox`)
    .set('Content-Type', 'application/json')
    .set('X-Sandbox-Signature', signature)
    .send(body.toString());
}

/** Le payeur valide sur son téléphone, puis le prestataire notifie FasoRent. */
async function pay(u: TestUser, bookingId: string, purpose = 'BOOKING') {
  const p = await initiate(u, bookingId, purpose).expect(201);
  sandbox.simulate(p.body.providerReference, 'SUCCEEDED');
  const hook = sandbox.webhook(p.body.providerReference);
  await webhook(hook.body, hook.signature).expect(200);
  return p.body as { id: string; providerReference: string };
}

async function entries(bookingId: string, finance: TestUser) {
  const res = await ctx.http
    .get(`${API}/admin/finance/ledger/entries`)
    .query({ bookingId })
    .set(bearer(finance))
    .expect(200);
  return res.body as {
    amount: number;
    origin: string;
    debitAccount: { code: string };
    creditAccount: { code: string };
  }[];
}

let financeAgent: TestUser;
async function finance(): Promise<TestUser> {
  if (financeAgent) return financeAgent;
  const f = await signUp(ctx, 'Agent Financier');
  await grantRole(ctx, f.id, 'finance_agent');
  const secret = await enableMfa(ctx, f);
  financeAgent = await loginWithMfa(ctx, f, secret);
  return financeAgent;
}

describe('REC-009 · paiement confirmé par le serveur', () => {
  it('le navigateur ne confirme rien : seul le webhook signé, vérifié auprès du prestataire, confirme', async () => {
    const b = await payable();
    const idem = key();
    const p = await initiate(renter, b.id, 'BOOKING', idem).expect(201);
    expect(p.body).toMatchObject({ status: 'PENDING', amount: 21_000, instructions: { type: 'ussd' } });
    // Même clé : même réponse, aucune seconde transaction.
    const again = await initiate(renter, b.id, 'BOOKING', idem).expect(201);
    expect(again.body.id).toBe(p.body.id);

    // Webhook reçu alors que le prestataire n'a rien encaissé : la vérification serveur ne confirme pas.
    const early = sandbox.webhook(p.body.providerReference);
    await webhook(early.body, early.signature).expect(200);
    let view = await ctx.http.get(`${API}/bookings/${b.id}`).set(bearer(renter)).expect(200);
    expect(view.body.status).toBe('AWAITING_PAYMENT');

    sandbox.simulate(p.body.providerReference, 'SUCCEEDED');
    const hook = sandbox.webhook(p.body.providerReference, 'payment', `evt_${key()}`);
    await webhook(hook.body, hook.signature).expect(200);
    view = await ctx.http.get(`${API}/bookings/${b.id}`).set(bearer(renter)).expect(200);
    expect(view.body.status).toBe('CONFIRMED');

    // Rejeu du même événement : ignoré, aucune double écriture.
    const replay = await webhook(hook.body, hook.signature).expect(200);
    expect(replay.body).toEqual({ received: true, duplicate: true });
    const f = await finance();
    const rows = await entries(b.id, f);
    expect(rows.filter((e) => e.origin === 'PAYMENT')).toHaveLength(1);
    expect(await ctx.db.paymentTransaction.count({ where: { bookingId: b.id, status: 'SUCCEEDED' } })).toBe(
      1,
    );
  });

  it('signature invalide : 401 et rien n’est traité', async () => {
    const b = await payable();
    const p = await initiate(renter, b.id).expect(201);
    sandbox.simulate(p.body.providerReference, 'SUCCEEDED');
    const hook = sandbox.webhook(p.body.providerReference);
    const res = await webhook(hook.body, 'ab'.repeat(32)).expect(401);
    expect(res.body.error.code).toBe('WEBHOOK_SIGNATURE_INVALID');
    const view = await ctx.http.get(`${API}/bookings/${b.id}`).set(bearer(renter)).expect(200);
    expect(view.body.status).toBe('AWAITING_PAYMENT');
    // Le client peut demander une vérification serveur : elle confirme sans webhook.
    const v = await ctx.http.post(`${API}/payments/${p.body.id}/verify`).set(bearer(renter)).expect(200);
    expect(v.body.status).toBe('SUCCEEDED');
  });

  it('montant encaissé différent du montant attendu : paiement refusé', async () => {
    const b = await payable();
    const p = await initiate(renter, b.id).expect(201);
    sandbox.simulate(p.body.providerReference, 'SUCCEEDED', 1_000n);
    const hook = sandbox.webhook(p.body.providerReference);
    await webhook(hook.body, hook.signature).expect(200);
    const t = await ctx.http.get(`${API}/payments/${p.body.id}`).set(bearer(renter)).expect(200);
    expect(t.body).toMatchObject({ status: 'FAILED', failureCode: 'AMOUNT_MISMATCH' });
  });

  it('paiement arrivé après expiration : remboursé automatiquement', async () => {
    const b = await payable();
    const p = await initiate(renter, b.id).expect(201);
    await ctx.db.booking.update({ where: { id: b.id }, data: { status: 'EXPIRED' } });
    sandbox.simulate(p.body.providerReference, 'SUCCEEDED');
    const hook = sandbox.webhook(p.body.providerReference);
    await webhook(hook.body, hook.signature).expect(200);
    const refunds = await ctx.db.refund.findMany({ where: { bookingId: b.id } });
    expect(refunds).toMatchObject([{ status: 'SUCCEEDED', amount: 21_000n }]);
  });

  it('un tiers ne paie pas la réservation d’un autre ; le paiement direct passe par une preuve', async () => {
    const b = await payable();
    const intruder = await signUp(ctx, 'Intrus');
    await initiate(intruder, b.id).expect(404);

    const listingId = await publishedListing(ctx, owner, cat, { price: 5_000 });
    const d = await book(ctx, renter, {
      items: [{ listingId, quantity: 1 }],
      startsAt: day(30),
      endsAt: day(31),
      paymentMethod: 'DIRECT',
    }).expect(201);
    expect(d.body.status).toBe('CONFIRMED');
    const refused = await initiate(renter, d.body.id).expect(422);
    expect(refused.body.error.code).toBe('PAYMENT_NOT_ALLOWED');
    const proof = await uploadEvidence(ctx, renter);
    const decl = await ctx.http
      .post(`${API}/bookings/${d.body.id}/direct-payment`)
      .set(bearer(renter))
      .send({ proofMediaId: proof })
      .expect(201);
    expect(decl.body).toMatchObject({ method: 'DIRECT', status: 'PENDING', amount: 5_000 });
    await ctx.http.post(`${API}/payments/${decl.body.id}/confirm-direct`).set(bearer(renter)).expect(403);
    const ok = await ctx.http
      .post(`${API}/payments/${decl.body.id}/confirm-direct`)
      .set(bearer(owner))
      .expect(200);
    expect(ok.body.status).toBe('SUCCEEDED');
    // Commission due par le propriétaire (A-16), sans frais de service locataire.
    const bal = await ctx.http.get(`${API}/earnings/balance`).set(bearer(owner)).expect(200);
    expect(bal.body.commissionDue).toBeGreaterThanOrEqual(500);
  });
});

describe('REC-009 · remboursements', () => {
  it('partiels puis refus au-delà du payé ; écritures inverses', async () => {
    const b = await payable();
    const p = await pay(renter, b.id);
    const f = await finance();
    const refund = (amount: number) =>
      ctx.http
        .post(`${API}/admin/finance/refunds`)
        .set(bearer(f))
        .set('Idempotency-Key', key())
        .send({ transactionId: p.id, amount, justification: 'Geste commercial après réclamation' });
    await refund(5_000).expect(201);
    await refund(15_000).expect(201);
    const over = await refund(1_001).expect(422);
    expect(over.body.error).toMatchObject({
      code: 'REFUND_EXCEEDS_PAID',
      details: { paid: 21_000, alreadyRefunded: 20_000 },
    });
    await refund(1_000).expect(201);
    const rows = await entries(b.id, f);
    const refunded = rows.filter((e) => e.origin === 'REFUND').reduce((s, e) => s + e.amount, 0);
    expect(refunded).toBe(21_000);
    // Tout remboursé : le compte d'attente du prestataire revient à zéro pour cette réservation.
    const clearing = rows.reduce(
      (s, e) =>
        s +
        (e.debitAccount.code.startsWith('provider:') ? e.amount : 0) -
        (e.creditAccount.code.startsWith('provider:') ? e.amount : 0),
      0,
    );
    expect(clearing).toBe(0);
  });

  it('le support n’a aucun accès financier ; l’annulation rembourse selon la politique', async () => {
    const sup = await signUp(ctx, 'Agent Support');
    await grantRole(ctx, sup.id, 'support');
    await ctx.http.get(`${API}/admin/finance/payments`).set(bearer(sup)).expect(403);

    const b = await payable();
    await pay(renter, b.id);
    // Annulation par le propriétaire : remboursement intégral automatique.
    await ctx.http
      .post(`${API}/bookings/${b.id}/cancel`)
      .set(bearer(owner))
      .send({ details: 'Matériel en panne, désolé' })
      .expect(200);
    const refunds = await ctx.db.refund.findMany({ where: { bookingId: b.id } });
    expect(refunds).toMatchObject([{ status: 'SUCCEEDED', amount: 21_000n }]);
  });
});

describe('REC-010 / REC-011 / REC-012 · commissions, grand livre, caution', () => {
  it('répartition location / commission / frais, caution en passif, balance équilibrée', async () => {
    const b = await payable({ deposit: 50_000 });
    await pay(renter, b.id);
    const f = await finance();
    const rows = await entries(b.id, f);
    const credit = (prefix: string) =>
      rows.filter((e) => e.creditAccount.code.startsWith(prefix)).reduce((s, e) => s + e.amount, 0);
    expect(credit('platform:service_fee')).toBe(1_000);
    expect(credit('platform:commission')).toBe(2_000);
    expect(credit('owner:')).toBe(18_000);
    const commissions = await ctx.db.commission.findMany({ where: { bookingId: b.id } });
    expect(commissions.map((c) => [c.payer, Number(c.amount)]).sort()).toEqual([
      ['OWNER', 2_000],
      ['RENTER', 1_000],
    ]);

    // Caution encaissée en séquestre : passif, jamais en produit.
    await pay(renter, b.id, 'DEPOSIT');
    const after = await entries(b.id, f);
    const dep = after.filter((e) => e.origin === 'DEPOSIT');
    expect(dep).toMatchObject([{ amount: 50_000, creditAccount: { code: 'deposits:held:XOF' } }]);
    expect(after.some((e) => e.origin === 'DEPOSIT' && e.creditAccount.code.startsWith('platform:'))).toBe(
      false,
    );

    // Restitution après la location avec retenue motivée (dommages constatés).
    await ctx.db.booking.update({ where: { id: b.id }, data: { status: 'COMPLETED' } });
    await ctx.db.handover.create({
      data: {
        bookingId: b.id,
        kind: 'RETURN',
        recordedById: owner.id,
        conditionReport: 'Bon état général',
        damagesDeclared: 'Enceinte rayée',
        occurredAt: new Date(),
      },
    });
    await ctx.http
      .post(`${API}/bookings/${b.id}/deposit/settle`)
      .set(bearer(owner))
      .send({ retainAmount: 10_000 })
      .expect(422);
    const s = await ctx.http
      .post(`${API}/bookings/${b.id}/deposit/settle`)
      .set(bearer(owner))
      .send({ retainAmount: 10_000, reason: 'Enceinte rayée, réparation chiffrée' })
      .expect(200);
    expect(s.body).toMatchObject({ status: 'PARTIALLY_RETAINED', retainedAmount: 10_000 });
    const refunds = await ctx.db.refund.findMany({ where: { bookingId: b.id } });
    expect(refunds.map((r) => Number(r.amount))).toEqual([40_000]);

    const tb = await ctx.http.get(`${API}/admin/finance/ledger/trial-balance`).set(bearer(f)).expect(200);
    expect(tb.body.totals).toContainEqual(expect.objectContaining({ currency: 'XOF', balanced: true }));
  });

  it('le grand livre refuse toute modification ; correction par contre-écriture', async () => {
    const b = await payable();
    await pay(renter, b.id);
    const e = await ctx.db.ledgerEntry.findFirstOrThrow({ where: { bookingId: b.id } });
    await expect(ctx.db.ledgerEntry.update({ where: { id: e.id }, data: { amount: 1n } })).rejects.toThrow();
    await expect(ctx.db.ledgerEntry.delete({ where: { id: e.id } })).rejects.toThrow();
    const f = await finance();
    const rev = await ctx.http
      .post(`${API}/admin/finance/ledger/entries/${e.id}/reverse`)
      .set(bearer(f))
      .send({ justification: 'Écriture saisie en double' })
      .expect(201);
    expect(rev.body).toMatchObject({ origin: 'REVERSAL', amount: Number(e.amount), reversesEntryId: e.id });
  });

  it('nouvelle version de règle de commission : l’ancienne est close, jamais modifiée', async () => {
    const admin = await signUp(ctx, 'Super Admin Finances');
    await grantRole(ctx, admin.id, 'super_admin');
    const secret = await enableMfa(ctx, admin);
    const a = await loginWithMfa(ctx, admin, secret);
    const catId = await testCategory(ctx);
    const v1 = await ctx.http
      .post(`${API}/admin/finance/commission-rules`)
      .set(bearer(a))
      .send({
        countryCode: 'BF',
        categoryId: catId,
        payer: 'OWNER',
        rateBps: 1200,
        justification: 'Taux spécifique catégorie test',
      })
      .expect(201);
    const v2 = await ctx.http
      .post(`${API}/admin/finance/commission-rules`)
      .set(bearer(a))
      .send({
        countryCode: 'BF',
        categoryId: catId,
        payer: 'OWNER',
        rateBps: 800,
        supersedesId: v1.body.id,
        justification: 'Baisse décidée par le commanditaire',
      })
      .expect(201);
    const old = await ctx.db.commissionRule.findUniqueOrThrow({ where: { id: v1.body.id } });
    expect(old.rateBps).toBe(1200);
    expect(old.effectiveTo).not.toBeNull();
    expect(v2.body.supersedesId).toBe(v1.body.id);
    await expect(
      ctx.db.commissionRule.update({ where: { id: v1.body.id }, data: { rateBps: 1 } }),
    ).rejects.toThrow();
  });
});

describe('REC-011 · versements et rapprochement', () => {
  it('solde disponible après la location, demande, validation finance avec MFA', async () => {
    const o = await signUp(ctx, 'Propriétaire Versement');
    const b = await payable({ ownerUser: o });
    await pay(renter, b.id);
    let bal = await ctx.http.get(`${API}/earnings/balance`).set(bearer(o)).expect(200);
    expect(bal.body).toMatchObject({ balance: 18_000, heldForOngoingRentals: 18_000, available: 0 });
    await ctx.db.booking.update({ where: { id: b.id }, data: { status: 'COMPLETED' } });
    bal = await ctx.http.get(`${API}/earnings/balance`).set(bearer(o)).expect(200);
    expect(bal.body.available).toBe(18_000);

    const acc = await ctx.http
      .post(`${API}/payout-accounts`)
      .set(bearer(o))
      .send({
        kind: 'MOBILE_MONEY',
        providerKey: 'orange-money-bf',
        holderName: 'Propriétaire',
        number: '+226 70 12 34 56',
      })
      .expect(201);
    expect(acc.body.maskedNumber).toMatch(/3456$/);
    expect(
      JSON.stringify(await ctx.db.payoutAccount.findUnique({ where: { id: acc.body.id } })),
    ).not.toContain('70123456');
    const tooMuch = await ctx.http
      .post(`${API}/payouts`)
      .set(bearer(o))
      .set('Idempotency-Key', key())
      .send({ amount: 18_001, payoutAccountId: acc.body.id })
      .expect(422);
    expect(tooMuch.body.error.code).toBe('PAYOUT_INVALID');
    const req = await ctx.http
      .post(`${API}/payouts`)
      .set(bearer(o))
      .set('Idempotency-Key', key())
      .send({ amount: 18_000, payoutAccountId: acc.body.id })
      .expect(201);
    bal = await ctx.http.get(`${API}/earnings/balance`).set(bearer(o)).expect(200);
    expect(bal.body).toMatchObject({ pendingPayouts: 18_000, available: 0 });

    // Sans MFA, l'agent financier ne valide pas.
    const noMfa = await signUp(ctx, 'Agent Sans MFA');
    await grantRole(ctx, noMfa.id, 'finance_agent');
    await ctx.http
      .post(`${API}/admin/finance/payouts/${req.body.id}/approve`)
      .set(bearer(noMfa))
      .send({ justification: 'Validation hebdomadaire' })
      .expect(403);
    const f = await finance();
    const ok = await ctx.http
      .post(`${API}/admin/finance/payouts/${req.body.id}/approve`)
      .set(bearer(f))
      .send({ justification: 'Validation hebdomadaire' })
      .expect(200);
    expect(ok.body.status).toBe('PAID');
    bal = await ctx.http.get(`${API}/earnings/balance`).set(bearer(o)).expect(200);
    expect(bal.body).toMatchObject({ balance: 0, available: 0, pendingPayouts: 0 });
  });

  it('rapprochement : les paiements confirmés concordent avec le relevé, un écart est signalé', async () => {
    const from = new Date(Date.now() - 60_000);
    const b = await payable();
    const p = await pay(renter, b.id);
    // Écart volontaire : le relevé du prestataire contient un paiement inconnu de FasoRent.
    const ghost = await sandbox.initialize({
      amount: 777n,
      currency: 'XOF',
      reference: 'x',
      payerPhone: '+22670000000',
      description: 'x',
    });
    sandbox.simulate(ghost.providerReference, 'SUCCEEDED');
    const f = await finance();
    const r = await ctx.http
      .post(`${API}/admin/finance/reconciliation`)
      .set(bearer(f))
      .send({ from: from.toISOString(), to: new Date(Date.now() + 60_000).toISOString() })
      .expect(201);
    expect(r.body.matched).toBeGreaterThanOrEqual(1);
    expect(r.body.missingInternal).toBeGreaterThanOrEqual(1);
    const list = await ctx.http
      .get(`${API}/admin/finance/reconciliation/discrepancies`)
      .set(bearer(f))
      .expect(200);
    const gap = list.body.find(
      (d: { providerReference: string }) => d.providerReference === ghost.providerReference,
    );
    expect(gap).toMatchObject({ status: 'MISSING_INTERNAL', providerAmount: 777 });
    expect(
      await ctx.db.reconciliationRecord.count({ where: { transactionId: p.id, status: 'MATCHED' } }),
    ).toBe(1);
    await ctx.http
      .post(`${API}/admin/finance/reconciliation/${gap.id}/resolve`)
      .set(bearer(f))
      .send({ justification: 'Paiement hors plateforme, confirmé par le prestataire' })
      .expect(200);
  });
});
