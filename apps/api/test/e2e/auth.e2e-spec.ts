/**
 * REC-001 — Inscription et vérification : parcours testé.
 * Couvre aussi la gestion des sessions (§14.1) : rotation, détection de vol, déconnexion,
 * réinitialisation du mot de passe, verrouillage après échecs.
 */
import { API, Ctx, PASSWORD, bearer, closeApp, createApp, lastCode, randomPhone, signUp } from './helpers';

let ctx: Ctx;
beforeAll(async () => {
  ctx = await createApp();
});
afterAll(() => closeApp(ctx));

describe('REC-001 inscription et vérification du téléphone', () => {
  it('parcours complet : inscription, code SMS, connexion refusée avant vérification, vérification, profil', async () => {
    const phone = randomPhone();
    const local = phone.slice(4); // saisie sans indicatif
    const email = `Awa.${local}@Example.org`;
    const reg = await ctx.http
      .post(`${API}/auth/register`)
      .send({
        phone: local,
        password: PASSWORD,
        displayName: 'Awa Kaboré',
        email,
        acceptTerms: true,
      })
      .expect(201);
    expect(reg.body).toEqual({ phone, otpSentTo: expect.stringMatching(/^\+226 •• •• \d\d \d\d$/) });

    const user = await ctx.db.user.findUniqueOrThrow({ where: { phone } });
    expect(user.phoneVerifiedAt).toBeNull();
    expect(user.passwordHash).toMatch(/^\$argon2id\$/);
    expect(user.email).toBe(email.toLowerCase());
    expect(await ctx.db.outboxEvent.count({ where: { aggregateId: user.id, type: 'user.registered' } })).toBe(
      1,
    );

    const login = await ctx.http.post(`${API}/auth/login`).send({ phone, password: PASSWORD }).expect(403);
    expect(login.body.error.code).toBe('PHONE_NOT_VERIFIED');

    const bad = await ctx.http
      .post(`${API}/auth/verify-phone`)
      .send({ phone, code: '000000' === lastCode(ctx, phone) ? '111111' : '000000' })
      .expect(400);
    expect(bad.body.error.code).toBe('OTP_INVALID');

    const ok = await ctx.http
      .post(`${API}/auth/verify-phone`)
      .send({ phone, code: lastCode(ctx, phone) })
      .expect(200);
    expect(ok.body).toMatchObject({
      tokenType: 'Bearer',
      accessToken: expect.any(String),
      refreshToken: expect.any(String),
      mfa: false,
    });

    const me = await ctx.http.get(`${API}/users/me`).set(bearer(ok.body)).expect(200);
    expect(me.body).toMatchObject({
      phone,
      countryCode: 'BF',
      roles: [],
      permissions: [],
      profile: { displayName: 'Awa Kaboré' },
    });
    expect(me.body.phoneVerifiedAt).not.toBeNull();

    const verif = await ctx.http.get(`${API}/users/me/verification`).set(bearer(ok.body)).expect(200);
    expect(verif.body.phone.status).toBe('VERIFIED');
    expect(verif.body.identity.status).toBe('NOT_VERIFIED');

    // Le code ne sert qu'une fois.
    const again = await ctx.http
      .post(`${API}/auth/verify-phone`)
      .send({ phone, code: lastCode(ctx, phone) })
      .expect(400);
    expect(again.body.error.code).toBe('OTP_INVALID');
  });

  it('refuse un numéro déjà vérifié, mais laisse reprendre un numéro jamais vérifié', async () => {
    const u = await signUp(ctx);
    const dup = await ctx.http
      .post(`${API}/auth/register`)
      .send({ phone: u.phone, password: PASSWORD, displayName: 'Autre', acceptTerms: true })
      .expect(409);
    expect(dup.body.error.code).toBe('PHONE_ALREADY_REGISTERED');

    const phone = randomPhone();
    await ctx.http
      .post(`${API}/auth/register`)
      .send({ phone, password: 'premier-mot-de-passe', displayName: 'Squatteur', acceptTerms: true })
      .expect(201);
    await ctx.db.otpChallenge.updateMany({
      where: { phone },
      data: { createdAt: new Date(Date.now() - 120_000) },
    }); // passer le délai de renvoi
    await ctx.http
      .post(`${API}/auth/register`)
      .send({ phone, password: PASSWORD, displayName: 'Vrai titulaire', acceptTerms: true })
      .expect(201);
    const res = await ctx.http
      .post(`${API}/auth/verify-phone`)
      .send({ phone, code: lastCode(ctx, phone) })
      .expect(200);
    const me = await ctx.http.get(`${API}/users/me`).set(bearer(res.body)).expect(200);
    expect(me.body.profile.displayName).toBe('Vrai titulaire');
    await ctx.http.post(`${API}/auth/login`).send({ phone, password: 'premier-mot-de-passe' }).expect(401);
  });

  it('rejette les données invalides avec le format d’erreur normalisé', async () => {
    const res = await ctx.http
      .post(`${API}/auth/register`)
      .send({ phone: '+33612345678', password: 'court', displayName: 'X', acceptTerms: false, extra: 1 })
      .expect(400);
    expect(res.body.error).toMatchObject({
      code: 'VALIDATION_FAILED',
      details: expect.any(Array),
      requestId: expect.any(String),
    });

    const foreign = await ctx.http
      .post(`${API}/auth/register`)
      .send({ phone: '+33612345678', password: PASSWORD, displayName: 'Jean', acceptTerms: true })
      .expect(400);
    expect(foreign.body.error.code).toBe('COUNTRY_NOT_SUPPORTED');

    const landline = await ctx.http
      .post(`${API}/auth/register`)
      .send({ phone: '+22625301234', password: PASSWORD, displayName: 'Fixe', acceptTerms: true })
      .expect(400);
    expect(landline.body.error.code).toBe('PHONE_INVALID');
  });

  it('limite les essais de code et les renvois', async () => {
    const phone = randomPhone();
    await ctx.http
      .post(`${API}/auth/register`)
      .send({ phone, password: PASSWORD, displayName: 'Essais', acceptTerms: true })
      .expect(201);
    const good = lastCode(ctx, phone);
    const wrong = good === '123456' ? '654321' : '123456';
    for (let i = 0; i < 5; i++)
      await ctx.http.post(`${API}/auth/verify-phone`).send({ phone, code: wrong }).expect(400);
    const locked = await ctx.http.post(`${API}/auth/verify-phone`).send({ phone, code: good }).expect(429);
    expect(locked.body.error.code).toBe('OTP_TOO_MANY_ATTEMPTS');

    // Renvoi immédiat : réponse 202 identique, mais aucun nouveau SMS (délai de 60 s).
    const before = ctx.sms.sent.length;
    await ctx.http.post(`${API}/auth/resend-verification`).send({ phone }).expect(202);
    expect(ctx.sms.sent.length).toBe(before);
    // Numéro inconnu : même réponse.
    await ctx.http.post(`${API}/auth/resend-verification`).send({ phone: randomPhone() }).expect(202);

    await ctx.db.otpChallenge.updateMany({
      where: { phone },
      data: { createdAt: new Date(Date.now() - 120_000) },
    });
    await ctx.http.post(`${API}/auth/resend-verification`).send({ phone }).expect(202);
    expect(ctx.sms.sent.length).toBe(before + 1);
    await ctx.http
      .post(`${API}/auth/verify-phone`)
      .send({ phone, code: lastCode(ctx, phone) })
      .expect(200);
  });

  it('refuse un code expiré', async () => {
    const phone = randomPhone();
    await ctx.http
      .post(`${API}/auth/register`)
      .send({ phone, password: PASSWORD, displayName: 'Expiré', acceptTerms: true })
      .expect(201);
    await ctx.db.otpChallenge.updateMany({
      where: { phone },
      data: { expiresAt: new Date(Date.now() - 1000) },
    });
    const res = await ctx.http
      .post(`${API}/auth/verify-phone`)
      .send({ phone, code: lastCode(ctx, phone) })
      .expect(400);
    expect(res.body.error.code).toBe('OTP_EXPIRED');
  });
});

describe('sessions et connexion', () => {
  it('connexion, rotation du jeton de rafraîchissement et détection de rejeu', async () => {
    const u = await signUp(ctx);
    const login = await ctx.http
      .post(`${API}/auth/login`)
      .send({ phone: u.phone, password: PASSWORD })
      .expect(200);

    const r1 = await ctx.http
      .post(`${API}/auth/refresh`)
      .send({ refreshToken: login.body.refreshToken })
      .expect(200);
    expect(r1.body.refreshToken).not.toBe(login.body.refreshToken);
    // L'ancien jeton d'accès est lié à la session tournée : il ne vaut plus rien.
    await ctx.http.get(`${API}/users/me`).set(bearer(login.body)).expect(401);
    await ctx.http.get(`${API}/users/me`).set(bearer(r1.body)).expect(200);

    // Rejeu de l'ancien jeton de rafraîchissement : vol présumé, toutes les sessions tombent.
    const reuse = await ctx.http
      .post(`${API}/auth/refresh`)
      .send({ refreshToken: login.body.refreshToken })
      .expect(401);
    expect(reuse.body.error.code).toBe('TOKEN_REUSED');
    await ctx.http.get(`${API}/users/me`).set(bearer(r1.body)).expect(401);
    await ctx.http.get(`${API}/users/me`).set(bearer(u)).expect(401);
    await ctx.http.post(`${API}/auth/refresh`).send({ refreshToken: r1.body.refreshToken }).expect(401);
    expect(
      await ctx.db.auditLog.count({ where: { actorUserId: u.id, event: 'auth.refresh_reuse_detected' } }),
    ).toBe(1);
  });

  it('déconnexion de la session courante puis de toutes les sessions', async () => {
    const u = await signUp(ctx);
    const other = await ctx.http
      .post(`${API}/auth/login`)
      .send({ phone: u.phone, password: PASSWORD })
      .expect(200);
    const list = await ctx.http.get(`${API}/users/me/sessions`).set(bearer(u)).expect(200);
    expect(list.body).toHaveLength(2);
    expect(list.body.filter((s: { current: boolean }) => s.current)).toHaveLength(1);

    await ctx.http.post(`${API}/auth/logout`).set(bearer(u)).send({}).expect(204);
    await ctx.http.get(`${API}/users/me`).set(bearer(u)).expect(401);
    await ctx.http.get(`${API}/users/me`).set(bearer(other.body)).expect(200);

    await ctx.http.post(`${API}/auth/logout`).set(bearer(other.body)).send({ all: true }).expect(204);
    await ctx.http.post(`${API}/auth/refresh`).send({ refreshToken: other.body.refreshToken }).expect(401);
  });

  it('mauvais identifiants : même réponse pour un numéro inconnu, verrouillage après 5 échecs', async () => {
    const unknown = await ctx.http
      .post(`${API}/auth/login`)
      .send({ phone: randomPhone(), password: PASSWORD })
      .expect(401);
    expect(unknown.body.error.code).toBe('INVALID_CREDENTIALS');
    const malformed = await ctx.http
      .post(`${API}/auth/login`)
      .send({ phone: '12', password: PASSWORD })
      .expect(401);
    expect(malformed.body.error.code).toBe('INVALID_CREDENTIALS');

    const u = await signUp(ctx);
    for (let i = 0; i < 5; i++) {
      const r = await ctx.http
        .post(`${API}/auth/login`)
        .send({ phone: u.phone, password: 'pas-le-bon-mot' })
        .expect(401);
      expect(r.body.error.code).toBe('INVALID_CREDENTIALS');
    }
    const locked = await ctx.http
      .post(`${API}/auth/login`)
      .send({ phone: u.phone, password: PASSWORD })
      .expect(429);
    expect(locked.body.error.details.retryAfter).toBeGreaterThan(0);
    expect(await ctx.db.auditLog.count({ where: { actorUserId: u.id, event: 'auth.account_locked' } })).toBe(
      1,
    );
  });

  it('mot de passe oublié : code par SMS, nouveau mot de passe, sessions fermées', async () => {
    const u = await signUp(ctx);
    await ctx.http.post(`${API}/auth/forgot-password`).send({ phone: randomPhone() }).expect(202); // inconnu : même réponse
    await ctx.http.post(`${API}/auth/forgot-password`).send({ phone: u.phone }).expect(202);
    const code = lastCode(ctx, u.phone);
    expect(ctx.sms.lastTo(u.phone)).toContain('réinitialisation');

    await ctx.http
      .post(`${API}/auth/reset-password`)
      .send({ phone: u.phone, code, newPassword: 'nouveau-mot-de-passe-2027' })
      .expect(204);
    await ctx.http.get(`${API}/users/me`).set(bearer(u)).expect(401);
    await ctx.http.post(`${API}/auth/login`).send({ phone: u.phone, password: PASSWORD }).expect(401);
    await ctx.http
      .post(`${API}/auth/login`)
      .send({ phone: u.phone, password: 'nouveau-mot-de-passe-2027' })
      .expect(200);
    const replay = await ctx.http
      .post(`${API}/auth/reset-password`)
      .send({ phone: u.phone, code, newPassword: 'encore-un-autre-2027' })
      .expect(400);
    expect(replay.body.error.code).toBe('OTP_INVALID');
  });

  it('mise à jour du profil', async () => {
    const u = await signUp(ctx);
    const res = await ctx.http
      .patch(`${API}/users/me`)
      .set(bearer(u))
      .send({ displayName: '  Issa O.  ', city: 'Bobo-Dioulasso' })
      .expect(200);
    expect(res.body.profile).toMatchObject({ displayName: 'Issa O.', city: 'Bobo-Dioulasso' });
    await ctx.http.patch(`${API}/users/me`).set(bearer(u)).send({ locale: 'en' }).expect(400);
    await ctx.http.patch(`${API}/users/me`).set(bearer(u)).send({ phone: '+22670000000' }).expect(400);
  });
});
