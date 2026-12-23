/** Limite de débit sur la connexion (§14.1, protection contre le bourrage d'identifiants). */
import { API, Ctx, closeApp, createApp, randomPhone } from './helpers';

let ctx: Ctx;
beforeAll(async () => {
  process.env.THROTTLE_IN_TESTS = '1';
  ctx = await createApp();
});
afterAll(async () => {
  delete process.env.THROTTLE_IN_TESTS;
  await closeApp(ctx);
});

it('au-delà de 10 tentatives de connexion par minute : 429 RATE_LIMITED', async () => {
  const phone = randomPhone();
  for (let i = 0; i < 10; i++)
    await ctx.http.post(`${API}/auth/login`).send({ phone, password: 'xxxxxxxx' }).expect(401);
  const res = await ctx.http.post(`${API}/auth/login`).send({ phone, password: 'xxxxxxxx' }).expect(429);
  expect(res.body.error.code).toBe('RATE_LIMITED');
});
