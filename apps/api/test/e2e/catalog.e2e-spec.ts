/**
 * Lot 2 — catalogue.
 * REC-003 : catégories et attributs dynamiques créés depuis l'administration, sans redéploiement.
 * REC-004 : annonces et médias (publication, modération, stockage).
 * REC-005 : recherche (filtres, résultats vérifiés).
 */
import sharp from 'sharp';
import { FLAG_REGULATED_CATEGORIES } from '@fasorent/types';
import { API, bearer, closeApp, createApp, Ctx, enableMfa, grantRole, signUp, TestUser } from './helpers';
import { declare, pathOf, png, sha256, suffix, uploadPhoto, verifyIdentity } from './catalog-helpers';

let ctx: Ctx;
let admin: TestUser;
let moderator: TestUser;
let owner: TestUser;
const run = suffix();

// Arbre propre à cette exécution : les tests filtrent dessus et ne voient pas les données des exécutions précédentes.
let rootId: string;
let tentsId: string;
const rootSlug = `essai-${run}`;
const tentsSlug = `chapiteaux-${run}`;

const OUAGA = { latitude: 12.3714, longitude: -1.5197 };
const BOBO = { lat: 11.1771, lng: -4.2979 };

function adminPost(path: string, body: object) {
  return ctx.http.post(`${API}${path}`).set(bearer(admin)).send(body);
}

function listingBody(over: Record<string, unknown> = {}) {
  return {
    categoryId: tentsId,
    title: `Chapiteau de réception 10 × 20 m ${run}`,
    description: 'Grand chapiteau blanc avec bâches latérales, idéal pour mariages et baptêmes.',
    basePriceAmount: 75_000,
    basePriceUnit: 'DAY',
    depositAmount: 50_000,
    city: 'Ouagadougou',
    commune: 'Arrondissement 4',
    district: 'Gounghin',
    ...OUAGA,
    attributes: { capacite: 200, numero_serie: 'SN-001' },
    ...over,
  };
}

/** Brouillon → photo → soumission → vérification → publication. Renvoie l'identifiant. */
async function publish(u: TestUser, over: Record<string, unknown> = {}): Promise<string> {
  const created = await ctx.http.post(`${API}/listings`).set(bearer(u)).send(listingBody(over)).expect(201);
  const id = created.body.id;
  const photo = await uploadPhoto(ctx, u);
  await ctx.http
    .put(`${API}/listings/${id}/media`)
    .set(bearer(u))
    .send({ items: [{ mediaId: photo }] })
    .expect(200);
  await ctx.http.post(`${API}/listings/${id}/submit`).set(bearer(u)).expect(200);
  await ctx.http.post(`${API}/moderation/listings/${id}/approve`).set(bearer(moderator)).send({}).expect(200);
  return id;
}

beforeAll(async () => {
  ctx = await createApp();
  admin = await signUp(ctx, 'Admin Catalogue');
  await grantRole(ctx, admin.id, 'admin');
  await enableMfa(ctx, admin);
  moderator = await signUp(ctx, 'Modératrice');
  await grantRole(ctx, moderator.id, 'moderator');
  owner = await signUp(ctx, 'Loueur Ouaga');
  await verifyIdentity(ctx, owner.id);

  const root = await adminPost('/admin/categories', {
    slug: rootSlug,
    translations: [{ locale: 'fr', name: `Essai ${run}` }],
  }).expect(201);
  rootId = root.body.id;
  const tents = await adminPost('/admin/categories', {
    slug: tentsSlug,
    parentId: rootId,
    translations: [{ locale: 'fr', name: 'Chapiteaux et tentes' }],
  }).expect(201);
  tentsId = tents.body.id;
  await adminPost(`/admin/categories/${rootId}/attributes`, {
    key: 'capacite',
    type: 'INTEGER',
    labels: { fr: 'Capacité', en: 'Capacity' },
    isRequired: true,
    isFilterable: true,
  }).expect(201);
  await adminPost(`/admin/categories/${tentsId}/attributes`, {
    key: 'numero_serie',
    type: 'TEXT',
    labels: { fr: 'Numéro de série' },
    isSensitive: true,
  }).expect(201);
  await adminPost(`/admin/categories/${tentsId}/attributes`, {
    key: 'couleur',
    type: 'SELECT',
    labels: { fr: 'Couleur' },
    isFilterable: true,
    options: [
      { value: 'blanc', labels: { fr: 'Blanc' } },
      { value: 'rouge', labels: { fr: 'Rouge' } },
    ],
  }).expect(201);
});

afterAll(async () => {
  await ctx.db.featureFlag.update({ where: { key: FLAG_REGULATED_CATEGORIES }, data: { enabled: false } });
  await closeApp(ctx);
});

// ═══════════════════════════════ REC-003 ═══════════════════════════════

describe('REC-003 · catégories et attributs dynamiques', () => {
  it('catalogue initial (§3.1) : 12 familles, en français', async () => {
    const res = await ctx.http.get(`${API}/categories`).expect(200);
    const slugs = res.body.map((c: { slug: string }) => c.slug);
    for (const s of ['immobilier', 'vehicules', 'btp-engins', 'evenementiel', 'agriculture', 'nettoyage-pro'])
      expect(slugs).toContain(s);
    const events = res.body.find((c: { slug: string }) => c.slug === 'evenementiel');
    expect(events.name).toBe('Événementiel');
    expect(events.children.map((c: { slug: string }) => c.slug)).toContain('tentes-chapiteaux');
  });

  it('une catégorie créée dans l’administration apparaît aussitôt, avec ses attributs hérités', async () => {
    const tree = await ctx.http.get(`${API}/categories`).expect(200);
    const root = tree.body.find((c: { slug: string }) => c.slug === rootSlug);
    expect(root.children).toEqual([
      expect.objectContaining({ slug: tentsSlug, name: 'Chapiteaux et tentes' }),
    ]);

    const detail = await ctx.http.get(`${API}/categories/${tentsSlug}`).expect(200);
    expect(detail.body.breadcrumb.map((b: { slug: string }) => b.slug)).toEqual([rootSlug, tentsSlug]);
    // Hérité du parent, propre à la sous-catégorie ; l'attribut sensible n'est jamais public.
    expect(detail.body.attributes.map((a: { key: string }) => a.key)).toEqual(['capacite', 'couleur']);
    expect(detail.body.attributes[0]).toMatchObject({
      type: 'INTEGER',
      label: 'Capacité',
      isRequired: true,
      isFilterable: true,
    });
    expect(detail.body.attributes[1].options).toEqual([
      { value: 'blanc', label: 'Blanc' },
      { value: 'rouge', label: 'Rouge' },
    ]);

    const logged = await ctx.db.adminAction.findFirst({
      where: { action: 'category.create', resourceId: tentsId },
    });
    expect(logged?.actorUserId).toBe(admin.id);
  });

  it('traductions (EX-08) : repli sur le français, puis anglais une fois ajouté', async () => {
    let res = await ctx.http.get(`${API}/categories/${tentsSlug}?locale=en`).expect(200);
    expect(res.body.name).toBe('Chapiteaux et tentes');
    expect(res.body.attributes[0].label).toBe('Capacity');
    await ctx.http
      .put(`${API}/admin/categories/${tentsId}/translations`)
      .set(bearer(admin))
      .send({ locale: 'en', name: 'Tents and marquees' })
      .expect(200);
    res = await ctx.http
      .get(`${API}/categories/${tentsSlug}`)
      .set('Accept-Language', 'en-GB,en;q=0.9')
      .expect(200);
    expect(res.body.name).toBe('Tents and marquees');
  });

  it('garde-fous d’administration : droits, slug unique, cycle, justification, types', async () => {
    await ctx.http
      .post(`${API}/admin/categories`)
      .set(bearer(owner))
      .send({ slug: `x-${run}`, translations: [{ locale: 'fr', name: 'X' }] })
      .expect(403);
    await adminPost('/admin/categories', {
      slug: tentsSlug,
      translations: [{ locale: 'fr', name: 'Doublon' }],
    }).expect(409);
    await adminPost('/admin/categories', {
      slug: `sans-fr-${run}`,
      translations: [{ locale: 'en', name: 'No French' }],
    }).expect(400);
    const cycle = await ctx.http
      .patch(`${API}/admin/categories/${rootId}`)
      .set(bearer(admin))
      .send({ parentId: tentsId })
      .expect(400);
    expect(cycle.body.error.code).toBe('CATEGORY_CYCLE');
    await ctx.http
      .patch(`${API}/admin/categories/${tentsId}`)
      .set(bearer(admin))
      .send({ isActive: false })
      .expect(400);
    const dup = await adminPost(`/admin/categories/${tentsId}/attributes`, {
      key: 'capacite',
      type: 'INTEGER',
      labels: { fr: 'Encore' },
    }).expect(409);
    expect(dup.body.error.code).toBe('CONFLICT');
    const noOptions = await adminPost(`/admin/categories/${tentsId}/attributes`, {
      key: 'matiere',
      type: 'SELECT',
      labels: { fr: 'Matière' },
    }).expect(422);
    expect(noOptions.body.error.code).toBe('ATTRIBUTE_INVALID');
    await adminPost(`/admin/categories/${tentsId}/attributes`, {
      key: 'surface_m2',
      type: 'MEASURE',
      labels: { fr: 'Surface' },
    }).expect(422);
  });

  it('valeurs d’attribut validées selon le type (EX-07)', async () => {
    const bad = await ctx.http
      .post(`${API}/listings`)
      .set(bearer(owner))
      .send(listingBody({ attributes: { capacite: 'beaucoup' } }))
      .expect(422);
    expect(bad.body.error).toMatchObject({ code: 'ATTRIBUTE_INVALID', details: { key: 'capacite' } });
    const unknown = await ctx.http
      .post(`${API}/listings`)
      .set(bearer(owner))
      .send(listingBody({ attributes: { inconnu: 1 } }))
      .expect(422);
    expect(unknown.body.error.code).toBe('ATTRIBUTE_INVALID');
    const badOption = await ctx.http
      .post(`${API}/listings`)
      .set(bearer(owner))
      .send(listingBody({ attributes: { couleur: 'vert' } }))
      .expect(422);
    expect(badOption.body.error.code).toBe('ATTRIBUTE_INVALID');
    const parent = await ctx.http
      .post(`${API}/listings`)
      .set(bearer(owner))
      .send(listingBody({ categoryId: rootId }))
      .expect(422);
    expect(parent.body.error.message).toMatch(/sous-catégorie/);
  });

  it('attribut obligatoire manquant → 422 à la soumission ; une fois rempli, l’annonce se publie', async () => {
    const created = await ctx.http
      .post(`${API}/listings`)
      .set(bearer(owner))
      .send(listingBody({ attributes: {} }))
      .expect(201);
    const id = created.body.id;
    const photo = await uploadPhoto(ctx, owner);
    await ctx.http
      .put(`${API}/listings/${id}/media`)
      .set(bearer(owner))
      .send({ items: [{ mediaId: photo }] })
      .expect(200);
    const missing = await ctx.http.post(`${API}/listings/${id}/submit`).set(bearer(owner)).expect(422);
    expect(missing.body.error).toMatchObject({
      code: 'LISTING_INCOMPLETE',
      details: { missing: ['capacite'] },
    });

    await ctx.http
      .patch(`${API}/listings/${id}`)
      .set(bearer(owner))
      .send({ attributes: { capacite: 150, couleur: 'rouge' } })
      .expect(200);
    await ctx.http.post(`${API}/listings/${id}/submit`).set(bearer(owner)).expect(200);
    const published = await ctx.http
      .post(`${API}/moderation/listings/${id}/approve`)
      .set(bearer(moderator))
      .send({})
      .expect(200);
    expect(published.body.status).toBe('PUBLISHED');
    const pub = await ctx.http.get(`${API}/listings/${id}`).expect(200);
    expect(pub.body.attributes).toEqual([
      expect.objectContaining({ key: 'capacite', value: 150, display: '150' }),
      expect.objectContaining({ key: 'couleur', value: 'rouge', display: 'Rouge' }),
    ]);
  });
});

// ═══════════════════════════════ REC-004 ═══════════════════════════════

describe('REC-004 · médias', () => {
  it('type et taille contrôlés à la déclaration (A-06)', async () => {
    const exe = await ctx.http
      .post(`${API}/media/uploads`)
      .set(bearer(owner))
      .send({
        purpose: 'LISTING_PHOTO',
        mimeType: 'application/x-msdownload',
        sizeBytes: 100,
        sha256: 'a'.repeat(64),
      })
      .expect(400);
    expect(exe.body.error.code).toBe('MEDIA_TYPE_NOT_ALLOWED');
    const big = await ctx.http
      .post(`${API}/media/uploads`)
      .set(bearer(owner))
      .send({
        purpose: 'LISTING_PHOTO',
        mimeType: 'image/jpeg',
        sizeBytes: 10 * 1024 * 1024 + 1,
        sha256: 'a'.repeat(64),
      })
      .expect(400);
    expect(big.body.error).toMatchObject({
      code: 'MEDIA_TOO_LARGE',
      details: { maxBytes: 10 * 1024 * 1024 },
    });
    const longVideo = await ctx.http
      .post(`${API}/media/uploads`)
      .set(bearer(owner))
      .send({
        purpose: 'LISTING_VIDEO',
        mimeType: 'video/mp4',
        sizeBytes: 1000,
        sha256: 'a'.repeat(64),
        durationSec: 61,
      })
      .expect(400);
    expect(longVideo.body.error.code).toBe('MEDIA_TOO_LARGE');
  });

  it('envoi direct, contrôle de l’empreinte et du type réel, puis diffusion', async () => {
    const body = png(800, 600);
    const d = await declare(ctx, owner, body).expect(201);
    expect(d.body.upload).toMatchObject({ method: 'PUT', headers: { 'Content-Type': 'image/png' } });

    // Pas encore envoyé.
    const early = await ctx.http
      .post(`${API}/media/${d.body.mediaId}/complete`)
      .set(bearer(owner))
      .expect(400);
    expect(early.body.error.code).toBe('MEDIA_NOT_UPLOADED');
    // Contenu différent de la déclaration : refusé par le stockage.
    const tampered = Buffer.from(body);
    tampered.writeUInt8(tampered.readUInt8(tampered.length - 1) ^ 0xff, tampered.length - 1);
    await ctx.http.put(pathOf(d.body.upload.url)).set('Content-Type', 'image/png').send(tampered).expect(400);
    // URL falsifiée.
    await ctx.http
      .put(pathOf(d.body.upload.url).replace(/.$/, 'x'))
      .set('Content-Type', 'image/png')
      .send(body)
      .expect(403);

    await ctx.http.put(pathOf(d.body.upload.url)).set('Content-Type', 'image/png').send(body).expect(200);
    const done = await ctx.http
      .post(`${API}/media/${d.body.mediaId}/complete`)
      .set(bearer(owner))
      .expect(200);
    expect(done.body).toMatchObject({ status: 'READY', width: 800, height: 600, mimeType: 'image/png' });

    const served = await ctx.http.get(pathOf(done.body.url)).expect(200);
    expect(served.headers['content-type']).toBe('image/png');
    expect(served.headers['x-content-type-options']).toBe('nosniff');
    expect(sha256(served.body)).toBe(sha256(body));

    // Le média d'un autre compte reste invisible.
    const other = await signUp(ctx, 'Curieux');
    await ctx.http.get(`${API}/media/${d.body.mediaId}`).set(bearer(other)).expect(404);
  });

  it('photo publique : dérivés WebP 400 et 1200 px, sans métadonnées, servis avec l’annonce', async () => {
    const body = await sharp({ create: { width: 1600, height: 1200, channels: 3, background: '#c8102e' } })
      .withMetadata({ exif: { IFD0: { Make: 'Téléphone', Copyright: 'Ouagadougou' } } })
      .jpeg({ quality: 90 })
      .toBuffer();
    const d = await ctx.http
      .post(`${API}/media/uploads`)
      .set(bearer(owner))
      .send({
        purpose: 'LISTING_PHOTO',
        mimeType: 'image/jpeg',
        sizeBytes: body.length,
        sha256: sha256(body),
      })
      .expect(201);
    await ctx.http.put(pathOf(d.body.upload.url)).set('Content-Type', 'image/jpeg').send(body).expect(200);
    const done = await ctx.http
      .post(`${API}/media/${d.body.mediaId}/complete`)
      .set(bearer(owner))
      .expect(200);
    expect(Object.keys(done.body.variants).sort()).toEqual(['w1200', 'w400']);
    for (const [name, width] of [
      ['w400', 400],
      ['w1200', 1200],
    ] as const) {
      const served = await ctx.http.get(pathOf(done.body.variants[name])).buffer(true).expect(200);
      expect(served.headers['content-type']).toBe('image/webp');
      const meta = await sharp(served.body as Buffer).metadata();
      expect(meta).toMatchObject({ format: 'webp', width });
      expect(meta.exif).toBeUndefined();
    }
  });

  it('fichier déguisé (PDF annoncé comme PNG) : refusé et supprimé', async () => {
    const pdf = Buffer.from('%PDF-1.7\n1 0 obj << >> endobj\ntrailer << >>\n%%EOF');
    const d = await declare(ctx, owner, pdf, 'image/png').expect(201);
    await ctx.http.put(pathOf(d.body.upload.url)).set('Content-Type', 'image/png').send(pdf).expect(200);
    const res = await ctx.http.post(`${API}/media/${d.body.mediaId}/complete`).set(bearer(owner)).expect(400);
    expect(res.body.error.code).toBe('MEDIA_CONTENT_MISMATCH');
    const row = await ctx.db.mediaFile.findUniqueOrThrow({ where: { id: d.body.mediaId } });
    expect(row.scanStatus).toBe('REJECTED');
    await ctx.http.get(pathOf(d.body.upload.url).replace('/local/', '/local/')).expect(404);
  });

  it('20 photos au plus par annonce, une seule couverture', async () => {
    const created = await ctx.http.post(`${API}/listings`).set(bearer(owner)).send(listingBody()).expect(201);
    const ids: string[] = [];
    // Médias déjà contrôlés insérés directement : le parcours d'envoi est couvert ci-dessus.
    for (let i = 0; i < 21; i++) {
      const m = await ctx.db.mediaFile.create({
        data: {
          ownerUserId: owner.id,
          visibility: 'PUBLIC',
          purpose: 'LISTING_PHOTO',
          storageKey: `public/test/${run}-${i}.png`,
          mimeType: 'image/png',
          sizeBytes: 100,
          sha256: sha256(png()),
          scanStatus: 'CLEAN',
          uploadedAt: new Date(),
        },
      });
      ids.push(m.id);
    }
    const tooMany = await ctx.http
      .put(`${API}/listings/${created.body.id}/media`)
      .set(bearer(owner))
      .send({ items: ids.map((mediaId) => ({ mediaId })) })
      .expect(422);
    expect(tooMany.body.error.code).toBe('MEDIA_LIMIT_REACHED');
    await ctx.http
      .put(`${API}/listings/${created.body.id}/media`)
      .set(bearer(owner))
      .send({
        items: [
          { mediaId: ids[0], isCover: true },
          { mediaId: ids[1], isCover: true },
        ],
      })
      .expect(422);
    const ok = await ctx.http
      .put(`${API}/listings/${created.body.id}/media`)
      .set(bearer(owner))
      .send({ items: ids.slice(0, 20).map((mediaId, i) => ({ mediaId, isCover: i === 3 })) })
      .expect(200);
    expect(ok.body.media).toHaveLength(20);
    expect(ok.body.cover.id).toBe(ids[3]);
    // Le média d'un autre compte ne peut pas être rattaché.
    const thief = await signUp(ctx, 'Voleur de photos');
    const theirs = await ctx.http.post(`${API}/listings`).set(bearer(thief)).send(listingBody()).expect(201);
    await ctx.http
      .put(`${API}/listings/${theirs.body.id}/media`)
      .set(bearer(thief))
      .send({ items: [{ mediaId: ids[0] }] })
      .expect(404);
  });
});

describe('REC-004 · statuts et modération', () => {
  it('parcours complet : brouillon, soumission, vérification, publication, journal et événement', async () => {
    const created = await ctx.http
      .post(`${API}/listings`)
      .set(bearer(owner))
      .send(listingBody({ quantity: 3 }))
      .expect(201);
    const id = created.body.id;
    expect(created.body).toMatchObject({
      status: 'DRAFT',
      units: 3,
      price: { amount: 75_000, currency: 'XOF', unit: 'DAY' },
    });

    const noPhoto = await ctx.http.post(`${API}/listings/${id}/submit`).set(bearer(owner)).expect(422);
    expect(noPhoto.body.error.details.missing).toEqual(['photos']);
    const photo = await uploadPhoto(ctx, owner);
    await ctx.http
      .put(`${API}/listings/${id}/media`)
      .set(bearer(owner))
      .send({ items: [{ mediaId: photo }] })
      .expect(200);

    // Brouillon invisible du public ; la modération ne publie pas un brouillon.
    await ctx.http.get(`${API}/listings/${id}`).expect(404);
    const early = await ctx.http
      .post(`${API}/moderation/listings/${id}/approve`)
      .set(bearer(moderator))
      .send({})
      .expect(409);
    expect(early.body.error.code).toBe('INVALID_TRANSITION');

    await ctx.http.post(`${API}/listings/${id}/submit`).set(bearer(owner)).expect(200);
    const queue = await ctx.http
      .get(`${API}/moderation/listings?limit=100`)
      .set(bearer(moderator))
      .expect(200);
    expect(queue.body.items.map((l: { id: string }) => l.id)).toContain(id);
    await ctx.http.get(`${API}/moderation/listings`).set(bearer(owner)).expect(403);

    // Le modérateur voit l'attribut sensible, pas le public.
    const forMod = await ctx.http.get(`${API}/moderation/listings/${id}`).set(bearer(moderator)).expect(200);
    expect(forMod.body.attributes.map((a: { key: string }) => a.key)).toContain('numero_serie');

    await ctx.http.post(`${API}/moderation/listings/${id}/review`).set(bearer(moderator)).expect(200);
    const edit = await ctx.http
      .patch(`${API}/listings/${id}`)
      .set(bearer(owner))
      .send({ title: 'Modifié pendant la vérification' })
      .expect(409);
    expect(edit.body.error.code).toBe('INVALID_TRANSITION');
    await ctx.http
      .post(`${API}/moderation/listings/${id}/approve`)
      .set(bearer(moderator))
      .send({ reason: 'Photos et description conformes' })
      .expect(200);

    const pub = await ctx.http.get(`${API}/listings/${id}`).expect(200);
    expect(pub.body).toMatchObject({
      id,
      units: 3,
      delivery: { pickup: true },
      location: { city: 'Ouagadougou', latitude: OUAGA.latitude },
    });
    expect(pub.body.status).toBeUndefined();
    expect(pub.body.attributes.map((a: { key: string }) => a.key)).toEqual(['capacite']);
    expect(pub.body.media).toHaveLength(1);

    const action = await ctx.db.moderationAction.findFirst({ where: { targetId: id, action: 'APPROVE' } });
    expect(action).toMatchObject({ moderatorId: moderator.id, reason: 'Photos et description conformes' });
    const event = await ctx.db.outboxEvent.findFirst({
      where: { aggregateId: id, type: 'listing.published' },
    });
    expect(event).not.toBeNull();
  });

  it('identité vérifiée exigée pour publier (A-21)', async () => {
    const newcomer = await signUp(ctx, 'Nouveau loueur');
    const created = await ctx.http
      .post(`${API}/listings`)
      .set(bearer(newcomer))
      .send(listingBody())
      .expect(201);
    const photo = await uploadPhoto(ctx, newcomer);
    await ctx.http
      .put(`${API}/listings/${created.body.id}/media`)
      .set(bearer(newcomer))
      .send({ items: [{ mediaId: photo }] })
      .expect(200);
    const res = await ctx.http
      .post(`${API}/listings/${created.body.id}/submit`)
      .set(bearer(newcomer))
      .expect(403);
    expect(res.body.error.code).toBe('IDENTITY_REQUIRED');

    // Revue manuelle par un modérateur (verifications.review), justifiée et journalisée.
    await ctx.http
      .post(`${API}/admin/verifications`)
      .set(bearer(moderator))
      .send({
        userId: newcomer.id,
        kind: 'IDENTITY',
        status: 'VERIFIED',
        justification: 'CNIB contrôlée en agence',
      })
      .expect(201);
    await ctx.http
      .post(`${API}/admin/verifications`)
      .set(bearer(moderator))
      .send({
        userId: moderator.id,
        kind: 'IDENTITY',
        status: 'VERIFIED',
        justification: 'Auto-validation interdite',
      })
      .expect(403);
    await ctx.http.post(`${API}/listings/${created.body.id}/submit`).set(bearer(newcomer)).expect(200);
  });

  it('transitions interdites rejetées ; une annonce suspendue disparaît (EX-10)', async () => {
    const id = await publish(owner);
    const again = await ctx.http.post(`${API}/listings/${id}/submit`).set(bearer(owner)).expect(409);
    expect(again.body.error).toMatchObject({
      code: 'INVALID_TRANSITION',
      details: { status: 'PUBLISHED', action: 'submit' },
    });
    await ctx.http
      .post(`${API}/moderation/listings/${id}/restore`)
      .set(bearer(moderator))
      .send({ reason: 'Rien à restaurer ici' })
      .expect(409);
    await ctx.http
      .post(`${API}/moderation/listings/${id}/suspend`)
      .set(bearer(moderator))
      .send({ reason: 'court' })
      .expect(400);

    await ctx.http
      .post(`${API}/moderation/listings/${id}/suspend`)
      .set(bearer(moderator))
      .send({ reason: 'Signalements répétés pour bien non conforme' })
      .expect(200);
    await ctx.http.get(`${API}/listings/${id}`).expect(404);
    const search = await ctx.http.get(`${API}/search?category=${rootSlug}&pageSize=50`).expect(200);
    expect(search.body.items.map((l: { id: string }) => l.id)).not.toContain(id);
    // Le propriétaire ne lève pas une suspension lui-même.
    await ctx.http.patch(`${API}/listings/${id}`).set(bearer(owner)).send({ basePriceAmount: 1 }).expect(409);
    await ctx.http.post(`${API}/listings/${id}/archive`).set(bearer(owner)).expect(409);

    await ctx.http
      .post(`${API}/moderation/listings/${id}/restore`)
      .set(bearer(moderator))
      .send({ reason: 'Vérification faite sur place' })
      .expect(200);
    await ctx.http.get(`${API}/listings/${id}`).expect(200);
    const history = await ctx.http.get(`${API}/moderation/listings/${id}`).set(bearer(moderator)).expect(200);
    expect(history.body.moderationHistory.map((h: { action: string }) => h.action)).toEqual([
      'RESTORE',
      'SUSPEND',
      'APPROVE',
    ]);
  });

  it('refus motivé, correction et nouvelle soumission ; archivage et suppression logique', async () => {
    const created = await ctx.http.post(`${API}/listings`).set(bearer(owner)).send(listingBody()).expect(201);
    const id = created.body.id;
    const photo = await uploadPhoto(ctx, owner);
    await ctx.http
      .put(`${API}/listings/${id}/media`)
      .set(bearer(owner))
      .send({ items: [{ mediaId: photo }] })
      .expect(200);
    await ctx.http.post(`${API}/listings/${id}/submit`).set(bearer(owner)).expect(200);
    await ctx.http
      .post(`${API}/moderation/listings/${id}/refuse`)
      .set(bearer(moderator))
      .send({})
      .expect(400);
    const refused = await ctx.http
      .post(`${API}/moderation/listings/${id}/refuse`)
      .set(bearer(moderator))
      .send({ reason: 'Description trop vague sur l’état' })
      .expect(200);
    expect(refused.body.status).toBe('REFUSED');
    await ctx.http
      .patch(`${API}/listings/${id}`)
      .set(bearer(owner))
      .send({ description: 'Chapiteau en très bon état, bâches neuves, montage inclus dans Ouagadougou.' })
      .expect(200);
    await ctx.http.post(`${API}/listings/${id}/submit`).set(bearer(owner)).expect(200);
    await ctx.http.post(`${API}/listings/${id}/withdraw`).set(bearer(owner)).expect(200);
    await ctx.http.post(`${API}/listings/${id}/archive`).set(bearer(owner)).expect(200);
    await ctx.http.post(`${API}/listings/${id}/unarchive`).set(bearer(owner)).expect(200);
    await ctx.http.delete(`${API}/listings/${id}`).set(bearer(owner)).expect(204);
    await ctx.http.get(`${API}/listings/mine/${id}`).set(bearer(owner)).expect(404);
    expect((await ctx.db.listing.findUniqueOrThrow({ where: { id } })).deletedAt).not.toBeNull();
  });

  it('modification de fond d’une annonce publiée : retour en modération ; prix seul : reste publiée', async () => {
    const id = await publish(owner);
    const price = await ctx.http
      .patch(`${API}/listings/${id}`)
      .set(bearer(owner))
      .send({ basePriceAmount: 80_000 })
      .expect(200);
    expect(price.body.status).toBe('PUBLISHED');
    const sameTitle = await ctx.http
      .patch(`${API}/listings/${id}`)
      .set(bearer(owner))
      .send({ attributes: { capacite: 200 } })
      .expect(200);
    expect(sameTitle.body.status).toBe('PUBLISHED');
    const material = await ctx.http
      .patch(`${API}/listings/${id}`)
      .set(bearer(owner))
      .send({ title: `Chapiteau 15 × 30 m ${run}` })
      .expect(200);
    expect(material.body.status).toBe('SUBMITTED');
    await ctx.http.get(`${API}/listings/${id}`).expect(404);
  });

  it('accès : seul le propriétaire gère son annonce ; un modérateur ne modère pas la sienne', async () => {
    const id = await publish(owner);
    const stranger = await signUp(ctx, 'Inconnu');
    await ctx.http
      .patch(`${API}/listings/${id}`)
      .set(bearer(stranger))
      .send({ basePriceAmount: 1 })
      .expect(404);
    await ctx.http.delete(`${API}/listings/${id}`).set(bearer(stranger)).expect(404);
    await verifyIdentity(ctx, moderator.id);
    const own = await ctx.http.post(`${API}/listings`).set(bearer(moderator)).send(listingBody()).expect(201);
    const photo = await uploadPhoto(ctx, moderator);
    await ctx.http
      .put(`${API}/listings/${own.body.id}/media`)
      .set(bearer(moderator))
      .send({ items: [{ mediaId: photo }] })
      .expect(200);
    await ctx.http.post(`${API}/listings/${own.body.id}/submit`).set(bearer(moderator)).expect(200);
    const self = await ctx.http
      .post(`${API}/moderation/listings/${own.body.id}/approve`)
      .set(bearer(moderator))
      .send({})
      .expect(403);
    expect(self.body.error.code).toBe('CANNOT_MODIFY_SELF');
  });

  it('annonce d’organisation : l’agent publie, le lecteur ne gère pas', async () => {
    const org = await ctx.http
      .post(`${API}/organizations`)
      .set(bearer(owner))
      .send({ name: `Location Pro ${run}` })
      .expect(201);
    await ctx.db.verification.create({
      data: {
        kind: 'BUSINESS',
        status: 'VERIFIED',
        organizationId: org.body.id,
        providerKey: 'test',
        decidedAt: new Date(),
      },
    });
    const agent = await signUp(ctx, 'Agent');
    const viewer = await signUp(ctx, 'Lecteur');
    await ctx.http
      .post(`${API}/organizations/${org.body.id}/members`)
      .set(bearer(owner))
      .send({ phone: agent.phone, role: 'AGENT' })
      .expect(201);
    await ctx.http
      .post(`${API}/organizations/${org.body.id}/members`)
      .set(bearer(owner))
      .send({ phone: viewer.phone, role: 'VIEWER' })
      .expect(201);

    await ctx.http
      .post(`${API}/listings`)
      .set(bearer(viewer))
      .send(listingBody({ organizationId: org.body.id }))
      .expect(403);
    const created = await ctx.http
      .post(`${API}/listings`)
      .set(bearer(agent))
      .send(listingBody({ organizationId: org.body.id }))
      .expect(201);
    expect(created.body.owner).toMatchObject({ type: 'organization', name: `Location Pro ${run}` });
    const photo = await uploadPhoto(ctx, agent);
    await ctx.http
      .put(`${API}/listings/${created.body.id}/media`)
      .set(bearer(agent))
      .send({ items: [{ mediaId: photo }] })
      .expect(200);
    await ctx.http.post(`${API}/listings/${created.body.id}/submit`).set(bearer(agent)).expect(200);
    await ctx.http
      .patch(`${API}/listings/${created.body.id}`)
      .set(bearer(viewer))
      .send({ basePriceAmount: 1 })
      .expect(403);
    const list = await ctx.http
      .get(`${API}/listings/mine?organizationId=${org.body.id}`)
      .set(bearer(viewer))
      .expect(200);
    expect(list.body.map((l: { id: string }) => l.id)).toEqual([created.body.id]);
  });
});

describe('REC-004 · catégories interdites et réglementées (EX-11, A-02)', () => {
  it('catégorie interdite : ni création, ni publication, même par la modération', async () => {
    const id = await publish(owner);
    const forbidden = await adminPost('/admin/categories', {
      slug: `interdit-${run}`,
      parentId: rootId,
      regulationLevel: 'FORBIDDEN',
      justification: 'Liste A-02 provisoire',
      translations: [{ locale: 'fr', name: 'Interdit' }],
    }).expect(201);
    const res = await ctx.http
      .post(`${API}/listings`)
      .set(bearer(owner))
      .send(listingBody({ categoryId: forbidden.body.id }))
      .expect(422);
    expect(res.body.error.code).toBe('CATEGORY_FORBIDDEN');
    await ctx.http
      .patch(`${API}/listings/${id}`)
      .set(bearer(owner))
      .send({ categoryId: forbidden.body.id })
      .expect(422);
    await adminPost('/admin/categories', {
      slug: `regle-${run}`,
      parentId: rootId,
      regulationLevel: 'REINFORCED',
      translations: [{ locale: 'fr', name: 'Sans justification' }],
    }).expect(400);
  });

  it('catégorie réglementée : fermée tant que A-02 n’est pas tranché, puis vérification obligatoire', async () => {
    const regulated = await adminPost('/admin/categories', {
      slug: `drones-${run}`,
      parentId: rootId,
      regulationLevel: 'REINFORCED',
      justification: 'Drones : autorisation de vol requise',
      translations: [{ locale: 'fr', name: 'Drones' }],
    }).expect(201);
    const closed = await ctx.http
      .post(`${API}/listings`)
      .set(bearer(owner))
      .send(listingBody({ categoryId: regulated.body.id }))
      .expect(422);
    expect(closed.body.error.code).toBe('CATEGORY_REGULATED_DISABLED');
    expect(
      (await ctx.http.get(`${API}/categories/${`drones-${run}`}`).expect(200)).body.regulationLevel,
    ).toBe('REINFORCED');

    await ctx.db.featureFlag.update({ where: { key: FLAG_REGULATED_CATEGORIES }, data: { enabled: true } });
    try {
      const created = await ctx.http
        .post(`${API}/listings`)
        .set(bearer(owner))
        .send(listingBody({ categoryId: regulated.body.id, attributes: { capacite: 5 } }))
        .expect(201);
      const photo = await uploadPhoto(ctx, owner);
      await ctx.http
        .put(`${API}/listings/${created.body.id}/media`)
        .set(bearer(owner))
        .send({ items: [{ mediaId: photo }] })
        .expect(200);
      await ctx.http.post(`${API}/listings/${created.body.id}/submit`).set(bearer(owner)).expect(200);
      const direct = await ctx.http
        .post(`${API}/moderation/listings/${created.body.id}/approve`)
        .set(bearer(moderator))
        .send({})
        .expect(409);
      expect(direct.body.error.message).toMatch(/vérification obligatoire/);
      await ctx.http
        .post(`${API}/moderation/listings/${created.body.id}/review`)
        .set(bearer(moderator))
        .expect(200);
      await ctx.http
        .post(`${API}/moderation/listings/${created.body.id}/approve`)
        .set(bearer(moderator))
        .send({})
        .expect(200);
      await ctx.http.get(`${API}/listings/${created.body.id}`).expect(200);
    } finally {
      await ctx.db.featureFlag.update({
        where: { key: FLAG_REGULATED_CATEGORIES },
        data: { enabled: false },
      });
    }
  });
});

describe('REC-004 · unités physiques, maintenance, blocages (EX-12, EX-13)', () => {
  const day = 86_400_000;
  const at = (d: number) => new Date(Date.UTC(2031, 0, 1) + d * day).toISOString();

  it('3 unités ; une en maintenance → 2 disponibles sur la période ; chevauchement refusé', async () => {
    const id = await publish(owner, { quantity: 3, title: `Groupe électrogène 20 kVA ${run}` });
    const assets = await ctx.http.get(`${API}/listings/${id}/assets`).set(bearer(owner)).expect(200);
    expect(assets.body.map((a: { inventoryNumber: string }) => a.inventoryNumber)).toEqual([
      'U-001',
      'U-002',
      'U-003',
    ]);
    const unit = assets.body[0].id;

    const avail = (q: number) =>
      ctx.http
        .get(`${API}/search?category=${rootSlug}&startsAt=${at(2)}&endsAt=${at(4)}&quantity=${q}&pageSize=50`)
        .expect(200)
        .then((r) => r.body.items.map((l: { id: string }) => l.id));
    expect(await avail(3)).toContain(id);

    const m = await ctx.http
      .post(`${API}/assets/${unit}/maintenance`)
      .set(bearer(owner))
      .send({ startsAt: at(1), endsAt: at(5), description: 'Vidange et filtres', costAmount: 35_000 })
      .expect(201);
    expect(m.body).toMatchObject({ costAmount: 35_000, blockId: expect.any(String) });
    expect(await avail(3)).not.toContain(id);
    expect(await avail(2)).toContain(id);

    const overlap = await ctx.http
      .post(`${API}/assets/${unit}/maintenance`)
      .set(bearer(owner))
      .send({ startsAt: at(3), endsAt: at(6), description: 'Seconde intervention' })
      .expect(409);
    expect(overlap.body.error.code).toBe('OCCUPANCY_CONFLICT');
    // Hors période : toutes les unités sont libres.
    const later = await ctx.http
      .get(`${API}/search?category=${rootSlug}&startsAt=${at(10)}&endsAt=${at(11)}&quantity=3&pageSize=50`)
      .expect(200);
    expect(later.body.items.map((l: { id: string }) => l.id)).toContain(id);

    const detail = await ctx.http.get(`${API}/assets/${unit}`).set(bearer(owner)).expect(200);
    expect(detail.body.maintenance).toHaveLength(1);
    expect(detail.body.upcomingOccupancies).toHaveLength(1);

    // Blocage de toute l'annonce, puis levée.
    const block = await ctx.http
      .post(`${API}/listings/${id}/blocks`)
      .set(bearer(owner))
      .send({ startsAt: at(20), endsAt: at(22), note: 'Fête de famille' })
      .expect(201);
    const blocked = await ctx.http
      .get(`${API}/search?category=${rootSlug}&startsAt=${at(20)}&endsAt=${at(21)}&pageSize=50`)
      .expect(200);
    expect(blocked.body.items.map((l: { id: string }) => l.id)).not.toContain(id);
    await ctx.http.delete(`${API}/listings/${id}/blocks/${block.body.id}`).set(bearer(owner)).expect(204);
    const freed = await ctx.http
      .get(`${API}/search?category=${rootSlug}&startsAt=${at(20)}&endsAt=${at(21)}&pageSize=50`)
      .expect(200);
    expect(freed.body.items.map((l: { id: string }) => l.id)).toContain(id);

    // Unité retirée : plus comptée.
    await ctx.http
      .patch(`${API}/assets/${assets.body[2].id}`)
      .set(bearer(owner))
      .send({ status: 'RETIRED' })
      .expect(200);
    expect(await avail(2)).not.toContain(id);
    await ctx.http
      .patch(`${API}/assets/${assets.body[2].id}`)
      .set(bearer(owner))
      .send({ notes: 'x' })
      .expect(409);

    // Lieu de stockage et numéro d'inventaire personnalisé.
    const loc = await ctx.http
      .post(`${API}/inventory-locations`)
      .set(bearer(owner))
      .send({ name: 'Dépôt de Kossodo' })
      .expect(201);
    const added = await ctx.http
      .post(`${API}/listings/${id}/assets`)
      .set(bearer(owner))
      .send({ inventoryNumber: 'GE-20-004', locationId: loc.body.id, condition: 'GOOD' })
      .expect(201);
    expect(added.body).toMatchObject({ inventoryNumber: 'GE-20-004', locationId: loc.body.id });
    await ctx.http
      .post(`${API}/listings/${id}/assets`)
      .set(bearer(owner))
      .send({ inventoryNumber: 'GE-20-004' })
      .expect(409);
    const stranger = await signUp(ctx, 'Autre loueur');
    await ctx.http.get(`${API}/assets/${unit}`).set(bearer(stranger)).expect(404);
  });
});

// ═══════════════════════════════ REC-005 ═══════════════════════════════

describe('REC-005 · recherche', () => {
  let reception: string;
  let bobo: string;
  let unverified: string;

  beforeAll(async () => {
    reception = await publish(owner, {
      title: `Chapiteau de réception ${run}`,
      basePriceAmount: 60_000,
      attributes: { capacite: 300, couleur: 'blanc' },
      ownerDeliveryEnabled: true,
      condition: 'VERY_GOOD',
    });
    bobo = await publish(owner, {
      title: `Tente de cérémonie ${run}`,
      city: 'Bobo-Dioulasso',
      commune: null,
      district: 'Koko',
      latitude: BOBO.lat,
      longitude: BOBO.lng,
      basePriceAmount: 25_000,
      attributes: { capacite: 80, couleur: 'rouge' },
      condition: 'GOOD',
    });
    // Identité révoquée après publication : l'annonce reste visible mais pas avec verified=true.
    const later = await signUp(ctx, 'Loueur révoqué');
    await verifyIdentity(ctx, later.id);
    unverified = await publish(later, {
      title: `Bâche de réception ${run}`,
      basePriceAmount: 15_000,
      attributes: { capacite: 40 },
    });
    await ctx.db.verification.create({
      data: {
        kind: 'IDENTITY',
        status: 'SUSPENDED',
        userId: later.id,
        providerKey: 'test',
        decidedAt: new Date(Date.now() + 1000),
      },
    });
  });

  const ids = (r: { body: { items: { id: string }[] } }) => r.body.items.map((l) => l.id);
  const search = (qs: string) =>
    ctx.http.get(`${API}/search?category=${rootSlug}&${qs.includes('pageSize') ? '' : 'pageSize=50&'}${qs}`);

  it('mot-clé sans accents et avec faute de frappe', async () => {
    expect(ids(await search(`q=${encodeURIComponent('chapiteau reception')}`).expect(200))).toContain(
      reception,
    );
    expect(ids(await search(`q=ceremonie`).expect(200))).toEqual([bobo]);
    expect(ids(await search(`q=chapitau`).expect(200))).toContain(reception);
    // Exclusion (opérateur de websearch) : appliquée telle quelle, sans tolérance aux fautes.
    const excl = ids(await search(`q=${encodeURIComponent('chapiteau -ceremonie')}`).expect(200));
    expect(excl).toContain(reception);
    expect(excl).not.toContain(bobo);
  });

  it('ville, quartier et proximité', async () => {
    const inBobo = ids(await search(`city=bobo-dioulasso`).expect(200));
    expect(inBobo).toEqual([bobo]);
    expect(ids(await search(`district=gounghin`).expect(200))).toContain(reception);
    const near = await search(`lat=12.3700&lng=-1.5200&radiusKm=5&sort=distance`).expect(200);
    expect(ids(near)).toContain(reception);
    expect(ids(near)).not.toContain(bobo);
    expect(near.body.items[0].distanceKm).toBeLessThan(5);
    expect(ids(await search(`lat=${BOBO.lat}&lng=${BOBO.lng}&radiusKm=20`).expect(200))).toEqual([bobo]);
    await search(`lat=12.37`).expect(400);
    await search(`sort=distance`).expect(400);
  });

  it('prix, état, livraison, attributs, vérification', async () => {
    const cheap = ids(await search(`priceMax=30000`).expect(200));
    expect(cheap).toEqual(expect.arrayContaining([bobo, unverified]));
    expect(cheap).not.toContain(reception);
    expect(ids(await search(`priceMin=50000&priceMax=65000`).expect(200))).toEqual([reception]);
    expect(ids(await search(`condition=GOOD`).expect(200))).toEqual([bobo]);
    expect(ids(await search(`delivery=owner&q=reception`).expect(200))).toEqual([reception]);
    expect(ids(await search(`a.capacite.min=250`).expect(200))).toEqual([reception]);
    expect(ids(await search(`a.capacite.min=50&a.capacite.max=100`).expect(200))).toEqual([bobo]);
    const red = ids(await search(`a.couleur=rouge`).expect(200));
    expect(red).toContain(bobo);
    expect(red).not.toContain(reception);
    expect(ids(await search(`a.couleur=rouge,blanc&a.capacite.min=250`).expect(200))).toEqual([reception]);
    expect(ids(await search(`q=reception`).expect(200))).toContain(unverified);
    expect(ids(await search(`q=reception&verified=true`).expect(200))).not.toContain(unverified);
  });

  it('tri, pagination, paramètres invalides', async () => {
    const asc = await search(`sort=price_asc&a.capacite.min=1`).expect(200);
    const prices = asc.body.items.map((l: { price: { amount: number } }) => l.price.amount);
    expect(prices).toEqual([...prices].sort((a, b) => a - b));
    const page1 = await search(`sort=price_asc&pageSize=2&page=1`).expect(200);
    const page2 = await search(`sort=price_asc&pageSize=2&page=2`).expect(200);
    expect(page1.body.total).toBe(page2.body.total);
    expect(ids(page1).some((id) => ids(page2).includes(id))).toBe(false);
    expect(page1.body.items[0]).toMatchObject({
      sponsored: false,
      cover: expect.objectContaining({ url: expect.any(String) }),
    });

    expect((await search(`a.inconnu=1`).expect(400)).body.error.code).toBe('ATTRIBUTE_INVALID');
    expect((await search(`a.numero_serie=SN-001`).expect(400)).body.error.code).toBe('ATTRIBUTE_INVALID');
    await search(`a.capacite.min=beaucoup`).expect(400);
    await search(`pageSize=500`).expect(400);
    await search(`hack=1`).expect(400);
    await ctx.http.get(`${API}/search?category=inexistante`).expect(404);
  });

  it('catégorie désactivée : ses annonces sortent de la recherche et de la consultation', async () => {
    const cat = await adminPost('/admin/categories', {
      slug: `ephemere-${run}`,
      parentId: rootId,
      translations: [{ locale: 'fr', name: 'Éphémère' }],
    }).expect(201);
    const id = await publish(owner, {
      categoryId: cat.body.id,
      title: `Stand éphémère ${run}`,
      attributes: { capacite: 30 },
    });
    expect(ids(await search(`q=ephemere`).expect(200))).toEqual([id]);
    await ctx.http
      .patch(`${API}/admin/categories/${cat.body.id}`)
      .set(bearer(admin))
      .send({ isActive: false, justification: 'Catégorie fusionnée avec chapiteaux' })
      .expect(200);
    expect(ids(await search(`q=ephemere`).expect(200))).toEqual([]);
    await ctx.http.get(`${API}/listings/${id}`).expect(404);
  });

  it('suggestions et favoris', async () => {
    const s = await ctx.http
      .get(`${API}/search/suggestions?q=${encodeURIComponent(`ceremonie ${run}`)}`)
      .expect(200);
    expect(s.body.titles).toContain(`Tente de cérémonie ${run}`);
    const cats = await ctx.http.get(`${API}/search/suggestions?q=evenem`).expect(200);
    expect(cats.body.categories).toContainEqual({ slug: 'evenementiel', name: 'Événementiel' });

    const fan = await signUp(ctx, 'Client fidèle');
    await ctx.http.put(`${API}/listings/${reception}/favorite`).set(bearer(fan)).expect(204);
    await ctx.http.put(`${API}/listings/${reception}/favorite`).set(bearer(fan)).expect(204);
    expect(
      (await ctx.http.get(`${API}/listings/favorites`).set(bearer(fan)).expect(200)).body.map(
        (l: { id: string }) => l.id,
      ),
    ).toEqual([reception]);
    await ctx.http.delete(`${API}/listings/${reception}/favorite`).set(bearer(fan)).expect(204);
    expect((await ctx.http.get(`${API}/listings/favorites`).set(bearer(fan)).expect(200)).body).toEqual([]);
  });
});
