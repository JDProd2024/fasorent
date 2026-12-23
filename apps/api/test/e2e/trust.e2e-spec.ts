/**
 * Lot 5 — confiance.
 * REC-016 : messagerie (non-membre → 403, coordonnées masquées avant confirmation, blocage) et
 *           notifications selon les préférences, sans doublon.
 * REC-017 : avis après une location terminée, en double aveugle ; signalement et modération.
 * REC-018 : litiges avec preuves immuables, notes internes, décision motivée et remboursement.
 * REC-001 / EX-39 / EX-54 : dossier de vérification privé, revue journalisée, purge à échéance.
 */
import { randomBytes } from 'node:crypto';
import { NotificationsService } from '../../src/notifications/notifications.service';
import { PAYMENT_PROVIDER, SandboxProvider } from '../../src/finance/provider';
import { ReviewsService } from '../../src/trust/reviews.service';
import { KycService } from '../../src/trust/kyc.service';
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
import { declare, pathOf, png } from './catalog-helpers';
import { book, day, key, publishedListing, testCategory, uploadEvidence } from './booking-helpers';

let ctx: Ctx;
let owner: TestUser;
let renter: TestUser;
let cat: string;
let notifications: NotificationsService;

beforeAll(async () => {
  ctx = await createApp();
  notifications = ctx.app.get(NotificationsService);
  owner = await signUp(ctx, 'Propriétaire Confiance');
  renter = await signUp(ctx, 'Locataire Confiance');
  cat = await testCategory(ctx);
  // Les événements laissés par les autres fichiers de test ne concernent pas celui-ci.
  await ctx.db.outboxEvent.updateMany({ where: { publishedAt: null }, data: { publishedAt: new Date() } });
});

afterAll(async () => {
  resetClock();
  await closeApp(ctx);
});

async function drain() {
  while ((await notifications.dispatch(500)) > 0);
}

/** Réservation en paiement direct, confirmée d'emblée (mode instantané). */
async function confirmed(o = owner, r = renter, from = 40) {
  const listingId = await publishedListing(ctx, o, cat, { price: 8_000 });
  const b = await book(ctx, r, {
    items: [{ listingId, quantity: 1 }],
    startsAt: day(from),
    endsAt: day(from + 1),
    paymentMethod: 'DIRECT',
  }).expect(201);
  expect(b.body.status).toBe('CONFIRMED');
  return { bookingId: b.body.id as string, reference: b.body.reference as string, listingId };
}

let admin: TestUser;
async function agent(): Promise<TestUser> {
  if (admin) return admin;
  const a = await signUp(ctx, 'Agent Litiges');
  await grantRole(ctx, a.id, 'admin');
  admin = await loginWithMfa(ctx, a, await enableMfa(ctx, a));
  return admin;
}

describe('REC-016 · messagerie', () => {
  it('non-membre → 403 ; coordonnées masquées avant confirmation, visibles après', async () => {
    const o = await signUp(ctx, 'Propriétaire Messagerie');
    const r = await signUp(ctx, 'Locataire Messagerie');
    const listingId = await publishedListing(ctx, o, cat);
    const first = await ctx.http
      .post(`${API}/conversations`)
      .set(bearer(r))
      .send({ listingId, message: 'Bonjour, disponible samedi ? Mon numéro : 70 12 34 56' })
      .expect(201);
    expect(first.body).toMatchObject({ masked: true });
    expect(first.body.body).not.toContain('70 12 34 56');
    const convId = first.body.conversationId;
    // Même annonce, même paire : même conversation.
    const again = await ctx.http
      .post(`${API}/conversations`)
      .set(bearer(r))
      .send({ listingId, message: 'Vous êtes là ?' })
      .expect(201);
    expect(again.body.conversationId).toBe(convId);

    const intruder = await signUp(ctx, 'Intrus Messagerie');
    const denied = await ctx.http
      .get(`${API}/conversations/${convId}/messages`)
      .set(bearer(intruder))
      .expect(403);
    expect(denied.body.error.code).toBe('CONVERSATION_FORBIDDEN');
    await ctx.http
      .post(`${API}/conversations/${convId}/messages`)
      .set(bearer(intruder))
      .send({ body: 'Coucou' })
      .expect(403);

    const inbox = await ctx.http.get(`${API}/conversations`).set(bearer(o)).expect(200);
    expect(inbox.body.find((c: { id: string }) => c.id === convId)).toMatchObject({ unread: 2 });
    const msgs = await ctx.http.get(`${API}/conversations/${convId}/messages`).set(bearer(o)).expect(200);
    expect(msgs.body).toHaveLength(2);
    expect(JSON.stringify(msgs.body)).not.toMatch(/70 12 34 56/);

    // Réservation ferme entre eux : les coordonnées passent.
    const b = await book(ctx, r, {
      items: [{ listingId, quantity: 1 }],
      startsAt: day(50),
      endsAt: day(51),
      paymentMethod: 'DIRECT',
    }).expect(201);
    expect(b.body.status).toBe('CONFIRMED');
    const after = await ctx.http
      .post(`${API}/conversations/${convId}/messages`)
      .set(bearer(o))
      .send({ body: 'Appelez-moi au 76 00 11 22' })
      .expect(201);
    expect(after.body).toMatchObject({ masked: false, body: 'Appelez-moi au 76 00 11 22' });
  });

  it('blocage : plus personne n’écrit ; déblocage ; anti-spam', async () => {
    const o = await signUp(ctx, 'Propriétaire Bloqueur');
    const r = await signUp(ctx, 'Locataire Insistant');
    const listingId = await publishedListing(ctx, o, cat);
    const c = await ctx.http
      .post(`${API}/conversations`)
      .set(bearer(r))
      .send({ listingId, message: 'Bonjour' })
      .expect(201);
    const id = c.body.conversationId;
    await ctx.http.post(`${API}/conversations/${id}/block`).set(bearer(o)).expect(204);
    const blocked = await ctx.http
      .post(`${API}/conversations/${id}/messages`)
      .set(bearer(r))
      .send({ body: 'Répondez !' })
      .expect(403);
    expect(blocked.body.error.code).toBe('USER_BLOCKED');
    await ctx.http.post(`${API}/conversations/${id}/unblock`).set(bearer(o)).expect(204);
    await ctx.http
      .post(`${API}/conversations/${id}/messages`)
      .set(bearer(r))
      .send({ body: 'Merci' })
      .expect(201);
    for (let i = 0; i < 18; i++)
      await ctx.http
        .post(`${API}/conversations/${id}/messages`)
        .set(bearer(r))
        .send({ body: `Message ${i}` })
        .expect(201);
    const spam = await ctx.http
      .post(`${API}/conversations/${id}/messages`)
      .set(bearer(r))
      .send({ body: 'Encore' })
      .expect(429);
    expect(spam.body.error.code).toBe('RATE_LIMITED');
  });
});

describe('REC-016 · notifications', () => {
  it('un événement → canaux selon les préférences, aucun doublon même traité deux fois', async () => {
    const o = await signUp(ctx, 'Propriétaire Notifié');
    const r = await signUp(ctx, 'Locataire Notifié');
    const { bookingId, reference } = await confirmed(o, r, 60);
    await drain();
    const smsFor = (phone: string) =>
      ctx.sms.sent.filter((s) => s.to === phone && s.text.includes(reference)).length;
    const ownerSms = smsFor(o.phone);
    expect(ownerSms).toBeGreaterThanOrEqual(1); // booking.created (+ confirmed)
    const list = await ctx.http.get(`${API}/notifications`).set(bearer(o)).expect(200);
    expect(list.body.items.map((n: { type: string }) => n.type)).toEqual(
      expect.arrayContaining(['booking.created']),
    );
    expect(list.body.items.find((n: { type: string }) => n.type === 'booking.created')).toMatchObject({
      bookingId,
      ref: reference,
    });

    // Reprise après panne : les mêmes événements sont retraités, rien n'est envoyé deux fois.
    const events = await ctx.db.outboxEvent.findMany({ where: { aggregateId: bookingId } });
    await ctx.db.outboxEvent.updateMany({
      where: { id: { in: events.map((e) => e.id) } },
      data: { publishedAt: null },
    });
    await drain();
    expect(smsFor(o.phone)).toBe(ownerSms);
    const n = await ctx.db.notification.groupBy({
      by: ['sourceEventId', 'userId', 'channel'],
      where: { sourceEventId: { in: events.map((e) => e.id) } },
      _count: true,
    });
    expect(n.every((g) => g._count === 1)).toBe(true);

    // Préférence : plus de SMS pour les nouvelles réservations.
    await ctx.http
      .put(`${API}/notifications/preferences`)
      .set(bearer(o))
      .send({ preferences: [{ type: 'booking.created', channel: 'SMS', enabled: false }] })
      .expect(200);
    const second = await confirmed(o, r, 62);
    await drain();
    const created = await ctx.db.notification.findMany({
      where: { userId: o.id, type: 'booking.created', payload: { path: ['ref'], equals: second.reference } },
    });
    expect(created.map((x) => x.channel).sort()).toEqual(['IN_APP']);

    // Lecture.
    const unread = await ctx.http.get(`${API}/notifications?unread=true`).set(bearer(o)).expect(200);
    expect(unread.body.unread).toBeGreaterThan(0);
    await ctx.http.post(`${API}/notifications/read-all`).set(bearer(o)).expect(204);
    const none = await ctx.http.get(`${API}/notifications?unread=true`).set(bearer(o)).expect(200);
    expect(none.body).toMatchObject({ unread: 0, items: [] });
  });
});

describe('REC-017 · avis', () => {
  it('seulement après une location terminée, en double aveugle', async () => {
    const { bookingId, listingId } = await confirmed(owner, renter, 70);
    const early = await ctx.http
      .post(`${API}/bookings/${bookingId}/reviews`)
      .set(bearer(renter))
      .send({ rating: 5 })
      .expect(422);
    expect(early.body.error.code).toBe('REVIEW_NOT_ALLOWED');
    await ctx.db.booking.update({ where: { id: bookingId }, data: { status: 'COMPLETED' } });

    await ctx.http
      .post(`${API}/bookings/${bookingId}/reviews`)
      .set(bearer(renter))
      .send({ rating: 4, comment: 'Matériel propre, propriétaire ponctuel.' })
      .expect(201);
    // L'autre partie ne voit rien tant qu'elle n'a pas donné le sien ; le public non plus.
    const seen = await ctx.http.get(`${API}/bookings/${bookingId}/reviews`).set(bearer(owner)).expect(200);
    expect(seen.body).toEqual([]);
    expect((await ctx.http.get(`${API}/listings/${listingId}/reviews`).expect(200)).body.count).toBe(0);
    await ctx.http
      .post(`${API}/bookings/${bookingId}/reviews`)
      .set(bearer(renter))
      .send({ rating: 1 })
      .expect(409);
    const third = await signUp(ctx, 'Faux Client');
    await ctx.http
      .post(`${API}/bookings/${bookingId}/reviews`)
      .set(bearer(third))
      .send({ rating: 1 })
      .expect(404);

    await ctx.http
      .post(`${API}/bookings/${bookingId}/reviews`)
      .set(bearer(owner))
      .send({ rating: 5, comment: 'Locataire soigneux.' })
      .expect(201);
    const both = await ctx.http.get(`${API}/bookings/${bookingId}/reviews`).set(bearer(owner)).expect(200);
    expect(both.body.map((r: { status: string }) => r.status)).toEqual(['PUBLISHED', 'PUBLISHED']);
    const pub = await ctx.http.get(`${API}/listings/${listingId}/reviews`).expect(200);
    expect(pub.body).toMatchObject({ count: 1, average: 4 });
    const user = await ctx.http.get(`${API}/users/${renter.id}/reviews`).expect(200);
    expect(user.body.items.some((r: { comment: string }) => r.comment === 'Locataire soigneux.')).toBe(true);
  });

  it('fin du délai : l’avis resté seul est publié ; avis signalé puis masqué par la modération', async () => {
    const { bookingId, listingId } = await confirmed(owner, renter, 80);
    await ctx.db.booking.update({ where: { id: bookingId }, data: { status: 'COMPLETED' } });
    const r = await ctx.http
      .post(`${API}/bookings/${bookingId}/reviews`)
      .set(bearer(renter))
      .send({ rating: 2, comment: 'Arnaque totale, voleur !' })
      .expect(201);
    const reviewId = r.body[0].id;
    await ctx.db.booking.update({
      where: { id: bookingId },
      data: {
        startsAt: new Date(Date.now() - 20 * 86_400_000),
        endsAt: new Date(Date.now() - 15 * 86_400_000),
      },
    });
    expect(await ctx.app.get(ReviewsService).publishDue()).toBeGreaterThanOrEqual(1);
    expect((await ctx.http.get(`${API}/listings/${listingId}/reviews`).expect(200)).body.count).toBe(1);

    const rep = await ctx.http
      .post(`${API}/reports`)
      .set(bearer(owner))
      .send({
        targetType: 'REVIEW',
        targetId: reviewId,
        reason: 'harassment',
        details: 'Propos diffamatoires',
      })
      .expect(201);
    await ctx.http
      .post(`${API}/reports`)
      .set(bearer(owner))
      .send({ targetType: 'REVIEW', targetId: reviewId, reason: 'harassment' })
      .expect(409);
    await ctx.http
      .post(`${API}/reports`)
      .set(bearer(renter))
      .send({ targetType: 'REVIEW', targetId: reviewId, reason: 'other' })
      .expect(422);
    const mod = await signUp(ctx, 'Modérateur Avis');
    await grantRole(ctx, mod.id, 'moderator');
    const queue = await ctx.http.get(`${API}/admin/reports`).set(bearer(mod)).expect(200);
    expect(queue.body.some((x: { id: string }) => x.id === rep.body.id)).toBe(true);
    await ctx.http
      .post(`${API}/admin/reports/${rep.body.id}/decide`)
      .set(bearer(mod))
      .send({ action: 'HIDE', justification: 'Propos injurieux sans élément factuel' })
      .expect(200);
    expect((await ctx.http.get(`${API}/listings/${listingId}/reviews`).expect(200)).body.count).toBe(0);
    expect(await ctx.db.moderationAction.count({ where: { targetId: reviewId, action: 'HIDE' } })).toBe(1);
  });

  it('signalement d’une annonce suspendue par la modération ; suspendre un compte exige users.suspend', async () => {
    const o = await signUp(ctx, 'Propriétaire Signalé');
    const listingId = await publishedListing(ctx, o, cat);
    const rep = await ctx.http
      .post(`${API}/reports`)
      .set(bearer(renter))
      .send({ targetType: 'LISTING', targetId: listingId, reason: 'prohibited_item' })
      .expect(201);
    const userRep = await ctx.http
      .post(`${API}/reports`)
      .set(bearer(renter))
      .send({ targetType: 'USER', targetId: o.id, reason: 'fraud' })
      .expect(201);
    const mod = await signUp(ctx, 'Modérateur Annonces');
    await grantRole(ctx, mod.id, 'moderator');
    await ctx.http
      .post(`${API}/admin/reports/${rep.body.id}/decide`)
      .set(bearer(mod))
      .send({ action: 'SUSPEND', justification: 'Objet interdit à la location' })
      .expect(200);
    expect((await ctx.db.listing.findUniqueOrThrow({ where: { id: listingId } })).status).toBe('SUSPENDED');
    await ctx.http
      .post(`${API}/admin/reports/${userRep.body.id}/decide`)
      .set(bearer(mod))
      .send({ action: 'SUSPEND', justification: 'Fraude répétée' })
      .expect(403);
    await ctx.http
      .post(`${API}/reports`)
      .set(bearer(renter))
      .send({ targetType: 'MESSAGE', targetId: listingId, reason: 'spam' })
      .expect(404);
  });
});

describe('REC-018 · litiges', () => {
  it('preuves immuables, notes internes, décision motivée, remboursement', async () => {
    const sandbox: SandboxProvider = ctx.app.get(PAYMENT_PROVIDER);
    const listingId = await publishedListing(ctx, owner, cat, { price: 10_000 });
    const b = await book(ctx, renter, {
      items: [{ listingId, quantity: 1 }],
      startsAt: day(90),
      endsAt: day(92),
      paymentMethod: 'PLATFORM',
    }).expect(201);
    const p = await ctx.http
      .post(`${API}/bookings/${b.body.id}/payments`)
      .set(bearer(renter))
      .set('Idempotency-Key', key())
      .send({ purpose: 'BOOKING' })
      .expect(201);
    sandbox.simulate(p.body.providerReference, 'SUCCEEDED');
    await ctx.http.post(`${API}/payments/${p.body.id}/verify`).set(bearer(renter)).expect(200);
    await ctx.http
      .post(`${API}/bookings/${b.body.id}/disputes`)
      .set(bearer(renter))
      .send({ type: 'not_as_described', description: 'La sono ne fonctionne pas du tout à la livraison.' })
      .expect(409);
    await ctx.db.booking.update({ where: { id: b.body.id }, data: { status: 'ACTIVE' } });

    const photo = await uploadEvidence(ctx, renter);
    const d = await ctx.http
      .post(`${API}/bookings/${b.body.id}/disputes`)
      .set(bearer(renter))
      .send({
        type: 'not_as_described',
        description: 'La sono ne fonctionne pas du tout à la livraison.',
        mediaIds: [photo],
      })
      .expect(201);
    expect(d.body).toMatchObject({
      status: 'OPEN',
      booking: { status: 'DISPUTED' },
      evidence: [{ sha256: expect.stringMatching(/^[0-9a-f]{64}$/), url: expect.any(String) }],
    });
    const id = d.body.id;
    const outsider = await signUp(ctx, 'Curieux Litige');
    await ctx.http.get(`${API}/disputes/${id}`).set(bearer(outsider)).expect(404);
    await ctx.http
      .post(`${API}/disputes/${id}/evidence`)
      .set(bearer(owner))
      .send({ description: 'Testée et fonctionnelle au départ, vidéo envoyée au locataire.' })
      .expect(201);
    // La preuve originale ne se modifie ni ne se supprime, même en base.
    const ev = await ctx.db.disputeEvidence.findFirstOrThrow({ where: { disputeId: id } });
    await expect(
      ctx.db.disputeEvidence.update({ where: { id: ev.id }, data: { description: 'modifiée' } }),
    ).rejects.toThrow();
    await expect(ctx.db.disputeEvidence.delete({ where: { id: ev.id } })).rejects.toThrow();

    await ctx.http
      .post(`${API}/disputes/${id}/messages`)
      .set(bearer(renter))
      .send({ body: 'Note', internal: true })
      .expect(403);
    const a = await agent();
    await ctx.http.post(`${API}/admin/disputes/${id}/assign`).set(bearer(a)).expect(200);
    await ctx.http
      .post(`${API}/disputes/${id}/messages`)
      .set(bearer(a))
      .send({ body: 'Vérifier la vidéo du propriétaire', internal: true })
      .expect(201);
    const forRenter = await ctx.http.get(`${API}/disputes/${id}`).set(bearer(renter)).expect(200);
    expect(forRenter.body.messages.some((m: { internal: boolean }) => m.internal)).toBe(false);
    const info = await ctx.http
      .post(`${API}/admin/disputes/${id}/request-info`)
      .set(bearer(a))
      .send({ justification: 'Merci d’envoyer une photo de la table de mixage.' })
      .expect(200);
    expect(info.body.status).toBe('AWAITING_INFO');
    const ev2 = await uploadEvidence(ctx, renter);
    const back = await ctx.http
      .post(`${API}/disputes/${id}/evidence`)
      .set(bearer(renter))
      .send({ mediaId: ev2 })
      .expect(201);
    expect(back.body.status).toBe('IN_REVIEW');

    const decided = await ctx.http
      .post(`${API}/admin/disputes/${id}/decide`)
      .set(bearer(a))
      .send({
        outcome: 'SPLIT',
        decisionText: 'Panne partielle établie par les photos ; remboursement d’une journée.',
        refundAmount: 10_500,
      })
      .expect(200);
    expect(decided.body).toMatchObject({
      status: 'DECIDED',
      outcome: 'SPLIT',
      booking: { status: 'COMPLETED' },
    });
    expect(await ctx.db.refund.findMany({ where: { bookingId: b.body.id } })).toMatchObject([
      { amount: 10_500n, status: 'SUCCEEDED' },
    ]);
    await ctx.http
      .post(`${API}/admin/disputes/${id}/decide`)
      .set(bearer(a))
      .send({ outcome: 'NO_ACTION', decisionText: 'Nouvelle décision qui ne doit pas passer.' })
      .expect(409);
    await ctx.http
      .post(`${API}/disputes/${id}/evidence`)
      .set(bearer(renter))
      .send({ description: 'Trop tard' })
      .expect(409);
  });
});

describe('REC-001 · vérification d’identité', () => {
  async function document(u: TestUser) {
    const body = png();
    const d = await declare(ctx, u, body, 'image/png', 'DOCUMENT').expect(201);
    await ctx.http.put(pathOf(d.body.upload.url)).set('Content-Type', 'image/png').send(body).expect(200);
    await ctx.http.post(`${API}/media/${d.body.mediaId}/complete`).set(bearer(u)).expect(200);
    return d.body.mediaId as string;
  }

  it('dépôt privé, revue journalisée, conservation puis purge', async () => {
    const u = await signUp(ctx, `Candidat ${randomBytes(2).toString('hex')}`);
    const cni = await document(u);
    const v = await ctx.http
      .post(`${API}/verifications`)
      .set(bearer(u))
      .send({ kind: 'IDENTITY', documents: [{ kind: 'cni', mediaId: cni }] })
      .expect(201);
    expect(v.body.status).toBe('PENDING');
    await ctx.http
      .post(`${API}/verifications`)
      .set(bearer(u))
      .send({ kind: 'IDENTITY', documents: [{ kind: 'cni', mediaId: cni }] })
      .expect(409);
    // La pièce d'un autre n'est pas utilisable.
    const thief = await signUp(ctx, 'Usurpateur');
    await ctx.http
      .post(`${API}/verifications`)
      .set(bearer(thief))
      .send({ kind: 'IDENTITY', documents: [{ kind: 'cni', mediaId: cni }] })
      .expect(404);

    const mod = await signUp(ctx, 'Vérificateur');
    await grantRole(ctx, mod.id, 'moderator');
    const detail = await ctx.http.get(`${API}/admin/verifications/${v.body.id}`).set(bearer(mod)).expect(200);
    expect(detail.body.verificationDocuments[0].url).toEqual(expect.any(String));
    expect(
      await ctx.db.adminAction.count({
        where: { action: 'verification.documents_viewed', resourceId: v.body.id, actorUserId: mod.id },
      }),
    ).toBe(1);
    const ok = await ctx.http
      .post(`${API}/admin/verifications/${v.body.id}/review`)
      .set(bearer(mod))
      .send({ status: 'VERIFIED', justification: 'Pièce lisible et conforme au selfie' })
      .expect(200);
    expect(ok.body.status).toBe('VERIFIED');
    const mine = await ctx.http.get(`${API}/verifications/me`).set(bearer(u)).expect(200);
    expect(mine.body[0]).toMatchObject({ kind: 'IDENTITY', status: 'VERIFIED' });
    expect(JSON.stringify(mine.body)).not.toContain(cni);
    const doc = await ctx.db.verificationDocument.findFirstOrThrow({ where: { verificationId: v.body.id } });
    expect(doc.purgeAfter!.getTime()).toBeGreaterThan(Date.now() + 365 * 86_400_000);

    await ctx.db.verificationDocument.update({
      where: { id: doc.id },
      data: { purgeAfter: new Date(Date.now() - 1000) },
    });
    expect(await ctx.app.get(KycService).purgeDue()).toBeGreaterThanOrEqual(1);
    expect((await ctx.db.mediaFile.findUniqueOrThrow({ where: { id: cni } })).deletedAt).not.toBeNull();
    const after = await ctx.http.get(`${API}/admin/verifications/${v.body.id}`).set(bearer(mod)).expect(200);
    expect(after.body.verificationDocuments[0].url).toBeNull();
  });
});
