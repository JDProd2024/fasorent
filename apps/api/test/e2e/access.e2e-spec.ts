/**
 * REC-002 — Permissions : tests d'accès positifs et négatifs.
 * Trois mécanismes combinés (§2) : rôles de plateforme (RBAC + MFA), appartenance à une
 * organisation, propriété de la ressource. Chaque refus est vérifié par son code d'erreur.
 */
import { ROLES } from '@fasorent/types';
import { authenticator } from 'otplib';
import {
  API,
  PASSWORD,
  Ctx,
  TestUser,
  advanceClock,
  bearer,
  closeApp,
  createApp,
  enableMfa,
  grantRole,
  loginWithMfa,
  resetClock,
  signUp,
} from './helpers';

let ctx: Ctx;
beforeAll(async () => {
  ctx = await createApp();
});
afterAll(() => closeApp(ctx));
afterEach(() => resetClock());

const justification = 'Test automatisé REC-002';

describe('visiteur non authentifié', () => {
  it.each([
    ['get', '/users/me'],
    ['get', '/organizations'],
    ['post', '/organizations'],
    ['get', '/admin/users'],
    ['post', '/auth/logout'],
  ] as const)('%s %s → 401', async (method, path) => {
    const res = await ctx.http[method](`${API}${path}`).expect(401);
    expect(res.body.error.code).toBe('UNAUTHENTICATED');
  });

  it('jeton falsifié ou mal formé → 401 TOKEN_INVALID', async () => {
    const u = await signUp(ctx);
    const forged = u.accessToken.slice(0, -2) + (u.accessToken.endsWith('a') ? 'bb' : 'aa');
    expect(
      (
        await ctx.http
          .get(`${API}/users/me`)
          .set({ Authorization: `Bearer ${forged}` })
          .expect(401)
      ).body.error.code,
    ).toBe('TOKEN_INVALID');
    expect(
      (await ctx.http.get(`${API}/users/me`).set({ Authorization: `Basic abc` }).expect(401)).body.error.code,
    ).toBe('TOKEN_INVALID');
  });

  it('routes publiques accessibles : santé', async () => {
    await ctx.http.get(`${API}/health`).expect(200);
  });
});

describe('rôles de plateforme', () => {
  it('un utilisateur ordinaire n’accède à aucune route d’administration', async () => {
    const u = await signUp(ctx);
    for (const path of ['/admin/users', '/admin/roles', '/admin/audit-logs', '/admin/admin-actions']) {
      const res = await ctx.http.get(`${API}${path}`).set(bearer(u)).expect(403);
      expect(res.body.error.code).toBe('FORBIDDEN');
    }
    const res = await ctx.http
      .post(`${API}/admin/users/${u.id}/roles`)
      .set(bearer(u))
      .send({ role: 'super_admin', justification })
      .expect(403);
    expect(res.body.error.code).toBe('FORBIDDEN');
  });

  it('support : lit les comptes, mais ne suspend pas, n’attribue pas de rôle, ne lit pas les journaux', async () => {
    const support = await signUp(ctx, 'Agent support');
    const target = await signUp(ctx);
    await grantRole(ctx, support.id, 'support');

    const list = await ctx.http
      .get(`${API}/admin/users`)
      .query({ q: target.phone.slice(-6) })
      .set(bearer(support))
      .expect(200);
    expect(list.body.items.map((x: { id: string }) => x.id)).toContain(target.id);
    await ctx.http.get(`${API}/admin/users/${target.id}`).set(bearer(support)).expect(200);

    await ctx.http
      .patch(`${API}/admin/users/${target.id}/status`)
      .set(bearer(support))
      .send({ status: 'SUSPENDED', justification })
      .expect(403);
    await ctx.http
      .post(`${API}/admin/users/${target.id}/roles`)
      .set(bearer(support))
      .send({ role: 'moderator', justification })
      .expect(403);
    await ctx.http.get(`${API}/admin/audit-logs`).set(bearer(support)).expect(403);
  });

  it('administrateur : MFA obligatoire, enrôlement puis connexion à deux facteurs', async () => {
    let admin = await signUp(ctx, 'Admin ops');
    await grantRole(ctx, admin.id, 'admin');

    const noMfa = await ctx.http.get(`${API}/admin/users`).set(bearer(admin)).expect(403);
    expect(noMfa.body.error.code).toBe('MFA_ENROLLMENT_REQUIRED');
    const me = await ctx.http.get(`${API}/users/me`).set(bearer(admin)).expect(200);
    expect(me.body.mfa).toEqual({ enabled: false, required: true, session: false });

    const secret = await enableMfa(ctx, admin);
    await ctx.http.get(`${API}/admin/users`).set(bearer(admin)).expect(200); // session élevée

    // Nouvelle connexion : le mot de passe seul ne suffit plus.
    admin = await loginWithMfa(ctx, admin, secret);
    await ctx.http.get(`${API}/admin/audit-logs`).set(bearer(admin)).expect(200);
    // L'administrateur opérationnel n'attribue pas de rôle (réservé au super administrateur).
    const other = await signUp(ctx);
    await ctx.http
      .post(`${API}/admin/users/${other.id}/roles`)
      .set(bearer(admin))
      .send({ role: 'support', justification })
      .expect(403);
  });

  it('second facteur : code faux refusé, code rejoué refusé', async () => {
    const fin = await signUp(ctx, 'Agent financier');
    await grantRole(ctx, fin.id, 'finance_agent');
    const secret = await enableMfa(ctx, fin);

    const step1 = await ctx.http
      .post(`${API}/auth/login`)
      .send({ phone: fin.phone, password: 'mot-de-passe-solide-2027' })
      .expect(200);
    const wrong = await ctx.http
      .post(`${API}/auth/mfa/verify`)
      .send({ mfaToken: step1.body.mfaToken, code: '000000' })
      .expect(401);
    expect(wrong.body.error.code).toBe('MFA_INVALID');

    // Même pas de temps que l'activation : le code a déjà servi.
    const replay = await ctx.http
      .post(`${API}/auth/mfa/verify`)
      .send({ mfaToken: step1.body.mfaToken, code: authenticator.generate(secret) })
      .expect(401);
    expect(replay.body.error.code).toBe('MFA_INVALID');

    advanceClock(30_000);
    const code = authenticator.generate(secret);
    await ctx.http.post(`${API}/auth/mfa/verify`).send({ mfaToken: step1.body.mfaToken, code }).expect(200);
    await ctx.http.post(`${API}/auth/mfa/verify`).send({ mfaToken: step1.body.mfaToken, code }).expect(401);

    // Un jeton MFA n'est pas un jeton d'accès.
    await ctx.http
      .get(`${API}/users/me`)
      .set({ Authorization: `Bearer ${step1.body.mfaToken}` })
      .expect(401);
  });

  describe('super administrateur', () => {
    let root: TestUser;
    beforeAll(async () => {
      root = await signUp(ctx, 'Super admin');
      await grantRole(ctx, root.id, 'super_admin');
      await enableMfa(ctx, root);
    });

    it('réinitialise le second facteur d’un agent (téléphone perdu) : sessions coupées, réenrôlement imposé', async () => {
      const agent = await signUp(ctx, 'Agent financier');
      await grantRole(ctx, agent.id, 'finance_agent');
      await enableMfa(ctx, agent);
      // Personne ne réinitialise son propre facteur, et pas sans le droit d'attribuer des rôles.
      await ctx.http
        .post(`${API}/admin/users/${root.id}/mfa/reset`)
        .set(bearer(root))
        .send({ justification })
        .expect(403);
      await ctx.http
        .post(`${API}/admin/users/${root.id}/mfa/reset`)
        .set(bearer(agent))
        .send({ justification })
        .expect(403);

      await ctx.http
        .post(`${API}/admin/users/${agent.id}/mfa/reset`)
        .set(bearer(root))
        .send({ justification })
        .expect(201);
      // Ancienne session révoquée au prochain renouvellement ; connexion sans second facteur…
      await ctx.http.post(`${API}/auth/refresh`).send({ refreshToken: agent.refreshToken }).expect(401);
      const login = await ctx.http
        .post(`${API}/auth/login`)
        .send({ phone: agent.phone, password: PASSWORD })
        .expect(200);
      expect(login.body.accessToken).toEqual(expect.any(String));
      // … mais le rôle reste inutilisable tant que le facteur n'est pas réactivé.
      const me = await ctx.http.get(`${API}/users/me`).set(bearer(login.body)).expect(200);
      expect(me.body.mfa).toEqual({ enabled: false, required: true, session: false });
      const denied = await ctx.http.get(`${API}/admin/finance/payouts`).set(bearer(login.body)).expect(403);
      expect(denied.body.error.code).toBe('MFA_ENROLLMENT_REQUIRED');

      const action = await ctx.db.adminAction.findFirst({
        where: { actorUserId: root.id, action: 'user.mfa_reset', resourceId: agent.id },
      });
      expect(action?.justification).toBe(justification);
    });

    it('attribue et retire un rôle, avec justification au journal d’administration', async () => {
      const target = await signUp(ctx);
      const short = await ctx.http
        .post(`${API}/admin/users/${target.id}/roles`)
        .set(bearer(root))
        .send({ role: 'moderator', justification: 'court' })
        .expect(400);
      expect(short.body.error.code).toBe('VALIDATION_FAILED');
      await ctx.http
        .post(`${API}/admin/users/${target.id}/roles`)
        .set(bearer(root))
        .send({ role: 'inexistant', justification })
        .expect(400);

      const granted = await ctx.http
        .post(`${API}/admin/users/${target.id}/roles`)
        .set(bearer(root))
        .send({ role: 'moderator', justification })
        .expect(201);
      expect(granted.body.roles).toEqual(['moderator']);
      const targetMe = await ctx.http.get(`${API}/users/me`).set(bearer(target)).expect(200);
      expect(targetMe.body.permissions).toContain('listings.moderate');

      await ctx.http
        .delete(`${API}/admin/users/${target.id}/roles/moderator`)
        .set(bearer(root))
        .send({ justification })
        .expect(200);
      const actions = await ctx.db.adminAction.findMany({
        where: { actorUserId: root.id, resourceId: target.id },
        orderBy: { id: 'asc' },
      });
      expect(actions.map((a) => a.action)).toEqual(['role.grant', 'role.revoke']);
      expect(actions[0]!.justification).toBe(justification);
    });

    it('ne peut modifier ni ses propres rôles ni son propre statut', async () => {
      const r1 = await ctx.http
        .delete(`${API}/admin/users/${root.id}/roles/super_admin`)
        .set(bearer(root))
        .send({ justification })
        .expect(403);
      expect(r1.body.error.code).toBe('CANNOT_MODIFY_SELF');
      const r2 = await ctx.http
        .patch(`${API}/admin/users/${root.id}/status`)
        .set(bearer(root))
        .send({ status: 'SUSPENDED', justification })
        .expect(403);
      expect(r2.body.error.code).toBe('CANNOT_MODIFY_SELF');
    });

    it('la suspension d’un compte coupe ses sessions immédiatement', async () => {
      const target = await signUp(ctx);
      await ctx.http
        .patch(`${API}/admin/users/${target.id}/status`)
        .set(bearer(root))
        .send({ status: 'SUSPENDED', justification })
        .expect(200);
      expect((await ctx.http.get(`${API}/users/me`).set(bearer(target)).expect(401)).body.error.code).toBe(
        'TOKEN_INVALID',
      );
      await ctx.http.post(`${API}/auth/refresh`).send({ refreshToken: target.refreshToken }).expect(401);
      const login = await ctx.http
        .post(`${API}/auth/login`)
        .send({ phone: target.phone, password: 'mot-de-passe-solide-2027' })
        .expect(403);
      expect(login.body.error.code).toBe('ACCOUNT_SUSPENDED');

      await ctx.http
        .patch(`${API}/admin/users/${target.id}/status`)
        .set(bearer(root))
        .send({ status: 'ACTIVE', justification })
        .expect(200);
      await ctx.http
        .post(`${API}/auth/login`)
        .send({ phone: target.phone, password: 'mot-de-passe-solide-2027' })
        .expect(200);
    });
  });
});

describe('matrice rôle × permission (EX-05)', () => {
  it.each(ROLES.map((r) => [r.key, r] as const))(
    '%s : permissions et exigence de MFA conformes à la définition',
    async (_key, role) => {
      const u = await signUp(ctx, `Rôle ${role.key}`);
      await grantRole(ctx, u.id, role.key);
      const me = await ctx.http.get(`${API}/users/me`).set(bearer(u)).expect(200);
      expect(me.body.roles).toEqual([role.key]);
      expect(me.body.permissions).toEqual([...role.permissions].sort());
      expect(me.body.mfa.required).toBe(role.requiresMfa);
    },
  );
});

describe('organisations (appartenance)', () => {
  let owner: TestUser;
  let outsider: TestUser;
  let orgId: string;

  beforeAll(async () => {
    owner = await signUp(ctx, 'Propriétaire agence');
    outsider = await signUp(ctx, 'Extérieur');
    const res = await ctx.http
      .post(`${API}/organizations`)
      .set(bearer(owner))
      .send({ name: 'Ouaga Location Matériel', registrationNumber: 'BF-OUA-2027-B-001' })
      .expect(201);
    expect(res.body).toMatchObject({ name: 'Ouaga Location Matériel', countryCode: 'BF', myRole: 'OWNER' });
    orgId = res.body.id;
  });

  it('un non-membre ne voit pas l’organisation (404, pas 403)', async () => {
    for (const path of [`/organizations/${orgId}`, `/organizations/${orgId}/members`]) {
      expect((await ctx.http.get(`${API}${path}`).set(bearer(outsider)).expect(404)).body.error.code).toBe(
        'NOT_FOUND',
      );
    }
    await ctx.http
      .post(`${API}/organizations/${orgId}/members`)
      .set(bearer(outsider))
      .send({ phone: outsider.phone, role: 'OWNER' })
      .expect(404);
    const mine = await ctx.http.get(`${API}/organizations`).set(bearer(outsider)).expect(200);
    expect(mine.body).toEqual([]);
  });

  it('rôles d’organisation : lecteur, gestionnaire, propriétaire', async () => {
    const viewer = await signUp(ctx, 'Lecteur');
    const manager = await signUp(ctx, 'Gestionnaire');
    const agent = await signUp(ctx, 'Agent');

    await ctx.http
      .post(`${API}/organizations/${orgId}/members`)
      .set(bearer(owner))
      .send({ phone: viewer.phone, role: 'VIEWER' })
      .expect(201);
    await ctx.http
      .post(`${API}/organizations/${orgId}/members`)
      .set(bearer(owner))
      .send({ phone: manager.phone, role: 'MANAGER' })
      .expect(201);
    const dup = await ctx.http
      .post(`${API}/organizations/${orgId}/members`)
      .set(bearer(owner))
      .send({ phone: viewer.phone, role: 'VIEWER' })
      .expect(409);
    expect(dup.body.error.code).toBe('CONFLICT');

    // Lecteur : lecture seule.
    await ctx.http.get(`${API}/organizations/${orgId}`).set(bearer(viewer)).expect(200);
    const members = await ctx.http
      .get(`${API}/organizations/${orgId}/members`)
      .set(bearer(viewer))
      .expect(200);
    expect(members.body).toHaveLength(3);
    expect(members.body[0]).not.toHaveProperty('phone'); // minimisation : pas de téléphone des collègues
    await ctx.http
      .post(`${API}/organizations/${orgId}/members`)
      .set(bearer(viewer))
      .send({ phone: agent.phone, role: 'AGENT' })
      .expect(403);

    // Gestionnaire : ajoute un agent, mais ne touche pas au rôle propriétaire.
    await ctx.http
      .post(`${API}/organizations/${orgId}/members`)
      .set(bearer(manager))
      .send({ phone: agent.phone, role: 'AGENT' })
      .expect(201);
    await ctx.http
      .patch(`${API}/organizations/${orgId}/members/${agent.id}`)
      .set(bearer(manager))
      .send({ role: 'OWNER' })
      .expect(403);
    await ctx.http
      .patch(`${API}/organizations/${orgId}/members/${owner.id}`)
      .set(bearer(manager))
      .send({ role: 'VIEWER' })
      .expect(403);
    await ctx.http
      .delete(`${API}/organizations/${orgId}/members/${owner.id}`)
      .set(bearer(manager))
      .expect(403);

    // Un membre peut partir de lui-même ; il perd alors l'accès.
    await ctx.http
      .delete(`${API}/organizations/${orgId}/members/${viewer.id}`)
      .set(bearer(viewer))
      .expect(204);
    await ctx.http.get(`${API}/organizations/${orgId}`).set(bearer(viewer)).expect(404);
  });

  it('l’organisation garde toujours au moins un propriétaire', async () => {
    const res = await ctx.http
      .delete(`${API}/organizations/${orgId}/members/${owner.id}`)
      .set(bearer(owner))
      .expect(409);
    expect(res.body.error.code).toBe('LAST_OWNER');
    await ctx.http
      .patch(`${API}/organizations/${orgId}/members/${owner.id}`)
      .set(bearer(owner))
      .send({ role: 'MANAGER' })
      .expect(409);
  });

  it('un administrateur FasoRent lit l’organisation avec organizations.read_all et le MFA', async () => {
    const admin = await signUp(ctx, 'Admin lecture');
    await grantRole(ctx, admin.id, 'admin');
    expect(
      (await ctx.http.get(`${API}/organizations/${orgId}`).set(bearer(admin)).expect(403)).body.error.code,
    ).toBe('MFA_REQUIRED');
    await enableMfa(ctx, admin);
    const res = await ctx.http.get(`${API}/organizations/${orgId}`).set(bearer(admin)).expect(200);
    expect(res.body.myRole).toBeNull();
    // Lire n'est pas gérer : pas d'ajout de membre.
    await ctx.http
      .post(`${API}/organizations/${orgId}/members`)
      .set(bearer(admin))
      .send({ phone: admin.phone, role: 'OWNER' })
      .expect(404);
  });
});

describe('propriété des ressources', () => {
  it('on ne ferme pas la session d’un autre compte', async () => {
    const a = await signUp(ctx);
    const b = await signUp(ctx);
    const bSessions = await ctx.http.get(`${API}/users/me/sessions`).set(bearer(b)).expect(200);
    const bSession = bSessions.body[0].id;
    await ctx.http.delete(`${API}/users/me/sessions/${bSession}`).set(bearer(a)).expect(404);
    await ctx.http.get(`${API}/users/me`).set(bearer(b)).expect(200);
    await ctx.http.delete(`${API}/users/me/sessions/${bSession}`).set(bearer(b)).expect(204);
    await ctx.http.get(`${API}/users/me`).set(bearer(b)).expect(401);
  });
});
