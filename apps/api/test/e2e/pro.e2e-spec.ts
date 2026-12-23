/**
 * Lots 6-7 — espace professionnel et administration (numérotation de l'annexe A).
 * REC-019 : agences et périmètre des collaborateurs, import CSV ligne à ligne, export, rapport PDF.
 * REC-020 : back-office par rôle (refus sans permission), journal d'administration immuable.
 * REC-021 : statistiques rapprochées du grand livre ; abonnements prépayés et factures sans trou ;
 *           sponsoring toujours signalé.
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
  signUp,
  TestUser,
} from './helpers';
import { key, publishedListing, testCategory } from './booking-helpers';

let ctx: Ctx;
let sandbox: SandboxProvider;
let owner: TestUser;
let orgId: string;
let catSlug: string;
let catId: string;

beforeAll(async () => {
  ctx = await createApp();
  sandbox = ctx.app.get(PAYMENT_PROVIDER);
  owner = await signUp(ctx, 'Gérant Agence Pro');
  const org = await ctx.http
    .post(`${API}/organizations`)
    .set(bearer(owner))
    .send({ name: `Faso Location ${key()}` })
    .expect(201);
  orgId = org.body.id;
  catId = await testCategory(ctx);
  catSlug = (await ctx.db.category.findUniqueOrThrow({ where: { id: catId } })).slug;
});

afterAll(() => closeApp(ctx));

async function payInvoice(u: TestUser, invoiceId: string) {
  const p = await ctx.http
    .post(`${API}/invoices/${invoiceId}/pay`)
    .set(bearer(u))
    .set('Idempotency-Key', key())
    .expect(201);
  sandbox.simulate(p.body.providerReference, 'SUCCEEDED');
  const hook = sandbox.webhook(p.body.providerReference);
  await ctx.http
    .post(`${API}/payments/webhooks/sandbox`)
    .set('Content-Type', 'application/json')
    .set('X-Sandbox-Signature', hook.signature)
    .send(hook.body.toString())
    .expect(200);
  return p.body;
}

describe('REC-019 · agences et périmètre des collaborateurs', () => {
  let agencyA: string;
  let agencyB: string;
  let agent: TestUser;
  let listingB: string;

  beforeAll(async () => {
    agencyA = (
      await ctx.http
        .post(`${API}/organizations/${orgId}/agencies`)
        .set(bearer(owner))
        .send({ name: 'Ouaga Centre', city: 'Ouagadougou' })
        .expect(201)
    ).body.id;
    agencyB = (
      await ctx.http
        .post(`${API}/organizations/${orgId}/agencies`)
        .set(bearer(owner))
        .send({ name: 'Bobo', city: 'Bobo-Dioulasso' })
        .expect(201)
    ).body.id;
    agent = await signUp(ctx, 'Agent Ouaga');
    const m = await ctx.http
      .post(`${API}/organizations/${orgId}/members`)
      .set(bearer(owner))
      .send({ phone: agent.phone, role: 'AGENT', agencyId: agencyA })
      .expect(201);
    expect(m.body.agencyId).toBe(agencyA);
    listingB = (
      await ctx.http
        .post(`${API}/listings`)
        .set(bearer(owner))
        .send({
          organizationId: orgId,
          agencyId: agencyB,
          categoryId: catId,
          title: 'Groupe électrogène 10 kVA',
          description: 'Groupe diesel insonorisé, livré plein.',
          basePriceAmount: 25_000,
          basePriceUnit: 'DAY',
          city: 'Bobo-Dioulasso',
        })
        .expect(201)
    ).body.id;
  });

  it('un agent rattaché crée dans son agence et ne touche pas aux autres', async () => {
    const mine = await ctx.http
      .post(`${API}/listings`)
      .set(bearer(agent))
      .send({
        organizationId: orgId,
        categoryId: catId,
        title: 'Bâche 10 x 20 m',
        description: 'Bâche blanche avec structure métallique.',
        basePriceAmount: 30_000,
        basePriceUnit: 'DAY',
        city: 'Ouagadougou',
      })
      .expect(201);
    expect((await ctx.db.listing.findUniqueOrThrow({ where: { id: mine.body.id } })).agencyId).toBe(agencyA);
    const other = await ctx.http
      .post(`${API}/listings`)
      .set(bearer(agent))
      .send({
        organizationId: orgId,
        agencyId: agencyB,
        categoryId: catId,
        title: 'Bâche 5 x 10 m',
        description: 'Bâche blanche avec structure métallique.',
        basePriceAmount: 15_000,
        basePriceUnit: 'DAY',
        city: 'Ouagadougou',
      })
      .expect(403);
    expect(other.body.error.code).toBe('FORBIDDEN');
    await ctx.http
      .patch(`${API}/listings/${listingB}`)
      .set(bearer(agent))
      .send({ title: 'Modifié par un autre' })
      .expect(403);
    const list = await ctx.http
      .get(`${API}/listings/mine`)
      .query({ organizationId: orgId })
      .set(bearer(agent))
      .expect(200);
    const ids = (list.body.items ?? list.body).map((l: { id: string }) => l.id);
    expect(ids).toContain(mine.body.id);
    expect(ids).not.toContain(listingB);
  });

  it('une agence encore utilisée ne se supprime pas', async () => {
    const r = await ctx.http
      .delete(`${API}/organizations/${orgId}/agencies/${agencyB}`)
      .set(bearer(owner))
      .expect(409);
    expect(r.body.error.details).toEqual({ listings: 1 });
    await ctx.http.delete(`${API}/organizations/${orgId}/agencies/${agencyB}`).set(bearer(agent)).expect(403);
  });
});

describe('REC-019 · import et export CSV', () => {
  const header = `titre;description;categorie;prix;unite;ville;quantite;agence`;

  it('signale chaque ligne fautive sans créer les autres en simulation, puis importe en brouillons', async () => {
    const csv = [
      header,
      `Chaises Napoléon;Chaises dorées pour mariages, par lot de 50.;${catSlug};"12 500";jour;Ouagadougou;3;Ouaga Centre`,
      `;Sans titre;${catSlug};1000;jour;Ouagadougou;1;`,
      `Tente;Tente de réception 6 x 12 m.;inconnue;abc;siècle;Ouagadougou;1;Nulle part`,
      `"Sono ""Pro"" 2 kW";"Sonorisation avec deux enceintes; table incluse.";${catSlug};40000;jour;Koudougou;1;`,
    ].join('\n');
    const dry = await ctx.http
      .post(`${API}/listings/import`)
      .query({ organizationId: orgId, dryRun: 'true' })
      .set(bearer(owner))
      .set('Content-Type', 'text/csv')
      .send(csv)
      .expect(200);
    expect(dry.body.errors).toHaveLength(2);
    expect(dry.body).toMatchObject({ dryRun: true, total: 4, created: 0, failed: 2 });
    expect(dry.body.errors.map((e: { line: number }) => e.line)).toEqual([3, 4]);
    const line4 = dry.body.errors[1].errors.join(' | ');
    expect(line4).toMatch(/categorie/);
    expect(line4).toMatch(/prix/);
    expect(line4).toMatch(/agence/);

    const before = await ctx.db.listing.count({ where: { organizationId: orgId } });
    const real = await ctx.http
      .post(`${API}/listings/import`)
      .query({ organizationId: orgId })
      .set(bearer(owner))
      .set('Content-Type', 'text/csv')
      .send(csv)
      .expect(200);
    expect(real.body).toMatchObject({ dryRun: false, total: 4, created: 2, failed: 2 });
    expect(await ctx.db.listing.count({ where: { organizationId: orgId } })).toBe(before + 2);
    const created = await ctx.db.listing.findMany({
      where: { id: { in: real.body.listings.map((l: { listingId: string }) => l.listingId) } },
      include: { _count: { select: { assets: true } } },
    });
    expect(created.every((l) => l.status === 'DRAFT')).toBe(true);
    const chairs = created.find((l) => l.title === 'Chaises Napoléon')!;
    expect(chairs.basePriceAmount).toBe(12_500n);
    expect(chairs._count.assets).toBe(3);
    expect(chairs.agencyId).not.toBeNull();
    expect(created.find((l) => l.title === 'Sono "Pro" 2 kW')).toBeDefined();
  });

  it('import de 100 annonces : 95 créées, 5 erreurs signalées avec leur numéro de ligne', async () => {
    const solo = await signUp(ctx, 'Loueur import massif');
    const lines = Array.from({ length: 100 }, (_, i) =>
      i % 20 === 7
        ? `Article ${i};Description suffisante ${i}.;${catSlug};-5;jour;Ouagadougou`
        : `Article ${i};Description suffisante ${i}.;${catSlug};${1000 + i};jour;Ouagadougou`,
    );
    const r = await ctx.http
      .post(`${API}/listings/import`)
      .set(bearer(solo))
      .set('Content-Type', 'text/csv')
      .send([`titre;description;categorie;prix;unite;ville`, ...lines].join('\r\n'))
      .expect(200);
    expect(r.body).toMatchObject({ total: 100, created: 95, failed: 5 });
    expect(r.body.errors.map((e: { line: number }) => e.line)).toEqual([9, 29, 49, 69, 89]);
    expect(await ctx.db.listing.count({ where: { ownerUserId: solo.id, status: 'DRAFT' } })).toBe(95);
  });

  it('refuse un en-tête invalide et un corps qui n’est pas du CSV', async () => {
    const bad = await ctx.http
      .post(`${API}/listings/import`)
      .set(bearer(owner))
      .set('Content-Type', 'text/csv')
      .send('nom;tarif\nx;1')
      .expect(422);
    expect(bad.body.error.details.unknown).toEqual(['nom', 'tarif']);
    await ctx.http.post(`${API}/listings/import`).set(bearer(owner)).send({ csv: 'x' }).expect(400);
  });

  it('exporte les annonces en CSV et le rapport d’activité en PDF', async () => {
    const r = await ctx.http
      .get(`${API}/exports/listings.csv`)
      .query({ organizationId: orgId })
      .set(bearer(owner))
      .expect(200);
    expect(r.headers['content-type']).toMatch(/text\/csv/);
    expect(r.text).toContain('Chaises Napoléon');
    const pdf = await ctx.http
      .get(`${API}/organizations/${orgId}/reports/activity.pdf`)
      .set(bearer(owner))
      .buffer(true)
      .parse((res, cb) => {
        const chunks: Buffer[] = [];
        res.on('data', (c: Buffer) => chunks.push(c));
        res.on('end', () => cb(null, Buffer.concat(chunks)));
      })
      .expect(200);
    expect((pdf.body as Buffer).subarray(0, 5).toString()).toBe('%PDF-');
  });
});

describe('REC-021 · abonnements prépayés et factures', () => {
  it('au-delà de l’offre gratuite, la création est refusée ; l’abonnement payé lève la limite', async () => {
    const small = (
      await ctx.http
        .post(`${API}/organizations`)
        .set(bearer(owner))
        .send({ name: `Petite structure ${key()}` })
        .expect(201)
    ).body.id;
    await ctx.db.listing.createMany({
      data: Array.from({ length: 10 }, (_, i) => ({
        ownerUserId: owner.id,
        organizationId: small,
        categoryId: catId,
        title: `Lot ${i}`,
        description: 'Annonce de remplissage.',
        countryCode: 'BF',
        currency: 'XOF',
        basePriceAmount: 1_000n,
        basePriceUnit: 'DAY' as const,
        bookingMode: 'REQUEST' as const,
        city: 'Ouagadougou',
      })),
    });
    const body = {
      organizationId: small,
      categoryId: catId,
      title: 'Onzième annonce',
      description: 'Au-delà de l’offre gratuite.',
      basePriceAmount: 5_000,
      basePriceUnit: 'DAY',
      city: 'Ouagadougou',
    };
    const refused = await ctx.http.post(`${API}/listings`).set(bearer(owner)).send(body).expect(403);
    expect(refused.body.error).toMatchObject({
      code: 'PLAN_LIMIT_REACHED',
      details: { limit: 10, used: 10, plan: null },
    });

    const plans = await ctx.http.get(`${API}/subscription-plans`).expect(200);
    expect(plans.body.map((p: { key: string }) => p.key)).toContain('pro-mensuel');
    const inv = await ctx.http
      .post(`${API}/organizations/${small}/subscriptions`)
      .set(bearer(owner))
      .send({ planKey: 'pro-mensuel' })
      .expect(201);
    expect(inv.body).toMatchObject({ kind: 'SUBSCRIPTION', status: 'ISSUED', amount: 15_000 });
    expect(inv.body.number).toMatch(/^FR-\d{4}-\d{6}$/);
    expect(inv.body.pdfUrl).toBeTruthy();
    await ctx.http
      .post(`${API}/organizations/${small}/subscriptions`)
      .set(bearer(owner))
      .send({ planKey: 'pro-mensuel' })
      .expect(409);

    await payInvoice(owner, inv.body.id);
    const subs = await ctx.http
      .get(`${API}/organizations/${small}/subscriptions`)
      .set(bearer(owner))
      .expect(200);
    expect(subs.body.active).toMatchObject({ status: 'ACTIVE' });
    expect(subs.body.limits).toMatchObject({ limit: 200, plan: 'pro-mensuel' });
    expect(
      (await ctx.http.get(`${API}/invoices/${inv.body.id}`).set(bearer(owner)).expect(200)).body.status,
    ).toBe('PAID');
    await ctx.http.post(`${API}/listings`).set(bearer(owner)).send(body).expect(201);

    // Revenu d'abonnement au grand livre, jamais dû au propriétaire.
    const sub = await ctx.db.ledgerAccount.findFirstOrThrow({
      where: { code: 'platform:subscriptions:XOF' },
    });
    expect(sub.type).toBe('REVENUE');

    // Expiration : retour à l'offre gratuite.
    await ctx.db.subscription.updateMany({
      where: { organizationId: small },
      data: { currentPeriodEnd: new Date(Date.now() - 1000) },
    });
    const { BillingService } = await import('../../src/pro/billing.service');
    expect(await ctx.app.get(BillingService).expireDue()).toBeGreaterThanOrEqual(1);
    await ctx.http.post(`${API}/listings`).set(bearer(owner)).send(body).expect(403);
  });

  it('numérotation continue même en concurrence, facture émise immuable', async () => {
    const orgs = await Promise.all(
      Array.from(
        { length: 5 },
        async (_, i) =>
          (
            await ctx.http
              .post(`${API}/organizations`)
              .set(bearer(owner))
              .send({ name: `Concurrente ${i} ${key()}` })
              .expect(201)
          ).body.id as string,
      ),
    );
    const invs = await Promise.all(
      orgs.map((o) =>
        ctx.http
          .post(`${API}/organizations/${o}/subscriptions`)
          .set(bearer(owner))
          .send({ planKey: 'pro-annuel' })
          .expect(201),
      ),
    );
    const nums = invs.map((r) => Number(String(r.body.number).slice(-6))).sort((a, b) => a - b);
    for (let i = 1; i < nums.length; i++) expect(nums[i]).toBe(nums[0]! + i);
    const year = new Date().getUTCFullYear();
    const all = (
      await ctx.db.invoice.findMany({
        where: { number: { startsWith: `FR-${year}-` } },
        select: { number: true },
      })
    )
      .map((r) => Number(r.number.slice(-6)))
      .sort((a, b) => a - b);
    expect(all.at(-1)! - all[0]! + 1).toBe(all.length);

    await expect(
      ctx.db.invoice.update({ where: { id: invs[0]!.body.id }, data: { amount: 1n } }),
    ).rejects.toThrow(/émise|immuable|issued/i);
    await expect(ctx.db.invoice.delete({ where: { id: invs[0]!.body.id } })).rejects.toThrow();
  });
});

describe('REC-021 · sponsoring signalé', () => {
  it('une annonce sponsorisée remonte en tête, marquée, sans doublon', async () => {
    const cat = await testCategory(ctx);
    const slug = (await ctx.db.category.findUniqueOrThrow({ where: { id: cat } })).slug;
    const plain = await publishedListing(ctx, owner, cat);
    const boosted = await publishedListing(ctx, owner, cat);
    await ctx.db.listing.update({
      where: { id: boosted },
      data: { publishedAt: new Date(Date.now() - 86_400_000) },
    });
    const inv = await ctx.http
      .post(`${API}/listings/${boosted}/sponsor`)
      .set(bearer(owner))
      .send({ placement: 'search_top', days: 7 })
      .expect(201);
    expect(inv.body).toMatchObject({ kind: 'SPONSORING', amount: 7_000 });
    let s = await ctx.http.get(`${API}/search`).query({ category: slug, sort: 'newest' }).expect(200);
    expect(s.body.items.every((i: { sponsored: boolean }) => !i.sponsored)).toBe(true);
    await payInvoice(owner, inv.body.id);
    s = await ctx.http.get(`${API}/search`).query({ category: slug, sort: 'newest' }).expect(200);
    expect(s.body.items.map((i: { id: string; sponsored: boolean }) => [i.id, i.sponsored])).toEqual([
      [boosted, true],
      [plain, false],
    ]);
    // Hors du périmètre de la recherche : jamais affichée.
    s = await ctx.http.get(`${API}/search`).query({ q: 'aucun résultat zzzz' }).expect(200);
    expect(s.body.items.find((i: { id: string }) => i.id === boosted)).toBeUndefined();
  });
});

describe('REC-020 · back-office par rôle et journal immuable', () => {
  let superAdmin: TestUser;

  beforeAll(async () => {
    superAdmin = await signUp(ctx, 'Super Admin Back-office');
    await grantRole(ctx, superAdmin.id, 'super_admin');
    superAdmin = await loginWithMfa(ctx, superAdmin, await enableMfa(ctx, superAdmin));
  });

  it('chaque rôle n’atteint que ses écrans', async () => {
    const expectations: [string, string, string, number][] = [
      // rôle, méthode, chemin, statut attendu
      ['analyst', 'get', '/admin/stats', 200],
      ['analyst', 'get', '/admin/actions', 403],
      ['analyst', 'get', '/admin/finance/payouts', 403],
      ['moderator', 'get', '/moderation/listings', 200],
      ['moderator', 'get', '/admin/stats', 403],
      ['moderator', 'get', '/admin/countries', 403],
      ['support', 'get', '/admin/stats', 403],
      ['support', 'get', '/admin/verifications/queue', 403],
    ];
    const users: Record<string, TestUser> = {};
    for (const [role, method, path, status] of expectations) {
      if (!users[role]) {
        users[role] = await signUp(ctx, `Rôle ${role}`);
        await grantRole(ctx, users[role].id, role);
      }
      const r = await (ctx.http as unknown as Record<string, (p: string) => import('supertest').Test>)[
        method
      ]!(`${API}${path}`).set(bearer(users[role]));
      expect([role, path, r.status]).toEqual([role, path, status]);
    }
    // Un rôle à second facteur sans MFA est refusé même avec la permission.
    const fin = await signUp(ctx, 'Finance sans MFA');
    await grantRole(ctx, fin.id, 'finance_agent');
    expect((await ctx.http.get(`${API}/admin/invoices`).set(bearer(fin)).expect(403)).body.error.code).toBe(
      'MFA_ENROLLMENT_REQUIRED',
    );
  });

  it('pays et devises : ajout journalisé, pays inactif à la création', async () => {
    const code = 'ZZ';
    await ctx.db.country.deleteMany({ where: { code } });
    await ctx.http
      .post(`${API}/admin/currencies`)
      .set(bearer(superAdmin))
      .send({ code: 'XAF', minorUnit: 0, symbol: 'FCFA', justification: 'Ouverture zone CEMAC' })
      .expect((r) => expect([201, 409]).toContain(r.status));
    const c = await ctx.http
      .post(`${API}/admin/countries`)
      .set(bearer(superAdmin))
      .send({
        code,
        name: 'Pays test',
        currencyCode: 'XAF',
        timezone: 'Africa/Douala',
        phonePrefix: '+237',
        justification: 'Préparation expansion',
      })
      .expect(201);
    expect(c.body.isActive).toBe(false);
    await ctx.http
      .post(`${API}/admin/countries`)
      .set(bearer(superAdmin))
      .send({
        code: `${code}`,
        name: 'Doublon',
        currencyCode: 'XAF',
        timezone: 'Africa/Douala',
        phonePrefix: '+237',
        justification: 'Tentative de doublon',
      })
      .expect(409);
    await ctx.http
      .patch(`${API}/admin/countries/${code}`)
      .set(bearer(superAdmin))
      .send({ isActive: true })
      .expect(400); // justification obligatoire
    await ctx.http
      .patch(`${API}/admin/countries/${code}`)
      .set(bearer(superAdmin))
      .send({ isActive: true, justification: 'Ouverture validée' })
      .expect(200);
    const j = await ctx.http
      .get(`${API}/admin/actions`)
      .query({ resourceType: 'country', resourceId: code, actorUserId: superAdmin.id })
      .set(bearer(superAdmin))
      .expect(200);
    expect(j.body.map((a: { action: string }) => a.action)).toEqual(['country.update', 'country.create']);
    expect(j.body[0]).toMatchObject({
      before: { isActive: false },
      after: { isActive: true },
      justification: 'Ouverture validée',
    });
    await ctx.db.country.delete({ where: { code } });
  });

  it('le journal d’administration refuse modification et suppression, même en base', async () => {
    const a = await ctx.db.adminAction.findFirstOrThrow({ orderBy: { createdAt: 'desc' } });
    await expect(
      ctx.db.adminAction.update({ where: { id: a.id }, data: { justification: 'falsifié' } }),
    ).rejects.toThrow();
    await expect(ctx.db.adminAction.delete({ where: { id: a.id } })).rejects.toThrow();
  });

  it('statistiques : chiffres financiers issus du grand livre, contrôles au vert', async () => {
    const r = await ctx.http.get(`${API}/admin/stats`).set(bearer(superAdmin)).expect(200);
    expect(r.body.checks).toMatchObject({ ledgerBalanced: true, commissionsReconciled: true });
    expect(r.body.revenue.subscriptions).toBeGreaterThanOrEqual(15_000);
    expect(r.body.revenue.sponsoring).toBeGreaterThanOrEqual(7_000);
    expect(r.body.revenue.total).toBe(
      r.body.revenue.commission +
        r.body.revenue.serviceFee +
        r.body.revenue.subscriptions +
        r.body.revenue.sponsoring,
    );
    await ctx.http
      .get(`${API}/admin/stats`)
      .query({ from: '2027-01-02', to: '2026-01-01' })
      .set(bearer(superAdmin))
      .expect(400);
    const o = await ctx.http.get(`${API}/organizations/${orgId}/stats`).set(bearer(owner)).expect(200);
    expect(o.body).toMatchObject({ currency: 'XOF', organization: { id: orgId } });
  });
});
