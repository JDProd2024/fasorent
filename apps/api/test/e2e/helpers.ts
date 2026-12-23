import { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import { PrismaClient } from '@prisma/client';
import { authenticator } from 'otplib';
import request from 'supertest';
import { AppModule } from '../../src/app.module';
import { seed } from '../../src/scripts/seed';
import { configureApp } from '../../src/setup';
import { ConsoleSmsSender, SMS_SENDER } from '../../src/sms/sms.sender';

export const API = '/api/v1';
export const PASSWORD = 'mot-de-passe-solide-2027';

export interface Ctx {
  app: NestExpressApplication;
  http: ReturnType<typeof request>;
  sms: ConsoleSmsSender;
  db: PrismaClient;
}

export async function createApp(): Promise<Ctx> {
  const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
  const app = moduleRef.createNestApplication<NestExpressApplication>({ logger: false, rawBody: true });
  configureApp(app);
  await app.init();
  const db = new PrismaClient();
  await seed(db);
  return { app, http: request(app.getHttpServer()), sms: app.get(SMS_SENDER), db };
}

export async function closeApp(ctx: Ctx): Promise<void> {
  await ctx.db.$disconnect();
  await ctx.app.close();
}

/** Numéro mobile burkinabè unique (préfixe 7x). */
export function randomPhone(): string {
  return '+2267' + String(Math.floor(Math.random() * 10_000_000)).padStart(7, '0');
}

export function lastCode(ctx: Ctx, phone: string): string {
  const text = ctx.sms.lastTo(phone);
  const m = text?.match(/\b(\d{6})\b/);
  if (!m) throw new Error(`Aucun code SMS pour ${phone}`);
  return m[1]!;
}

export interface TestUser {
  id: string;
  phone: string;
  accessToken: string;
  refreshToken: string;
}

/** Inscription + vérification : renvoie un compte connecté. */
export async function signUp(ctx: Ctx, displayName = 'Utilisateur Test'): Promise<TestUser> {
  const phone = randomPhone();
  await ctx.http
    .post(`${API}/auth/register`)
    .send({ phone, password: PASSWORD, displayName, acceptTerms: true })
    .expect(201);
  const res = await ctx.http
    .post(`${API}/auth/verify-phone`)
    .send({ phone, code: lastCode(ctx, phone) })
    .expect(200);
  const user = await ctx.db.user.findUniqueOrThrow({ where: { phone } });
  return { id: user.id, phone, accessToken: res.body.accessToken, refreshToken: res.body.refreshToken };
}

export async function grantRole(ctx: Ctx, userId: string, roleKey: string): Promise<void> {
  const role = await ctx.db.role.findUniqueOrThrow({ where: { key: roleKey } });
  await ctx.db.userRole.create({ data: { userId, roleId: role.id } });
}

export const bearer = (u: { accessToken: string }) => ({ Authorization: `Bearer ${u.accessToken}` });

/** Décale l'horloge vue par Date.now() (TOTP, JWT) sans toucher aux minuteries. */
const realNow = Date.now.bind(Date);
let offset = 0;
export function advanceClock(ms: number): void {
  offset += ms;
  jest.spyOn(Date, 'now').mockImplementation(() => realNow() + offset);
}
export function resetClock(): void {
  offset = 0;
  jest.restoreAllMocks();
}

/** Active le TOTP sur le compte et renvoie le secret ; la session courante devient MFA. */
export async function enableMfa(ctx: Ctx, u: TestUser): Promise<string> {
  const setup = await ctx.http.post(`${API}/auth/mfa/setup`).set(bearer(u)).expect(200);
  const secret: string = setup.body.secret;
  await ctx.http
    .post(`${API}/auth/mfa/enable`)
    .set(bearer(u))
    .send({ code: authenticator.generate(secret) })
    .expect(204);
  return secret;
}

/** Connexion complète avec second facteur (avance l'horloge d'un pas TOTP pour éviter le rejeu). */
export async function loginWithMfa(ctx: Ctx, u: TestUser, secret: string): Promise<TestUser> {
  const first = await ctx.http
    .post(`${API}/auth/login`)
    .send({ phone: u.phone, password: PASSWORD })
    .expect(200);
  expect(first.body).toEqual({ mfaRequired: true, mfaToken: expect.any(String) });
  advanceClock(30_000);
  const res = await ctx.http
    .post(`${API}/auth/mfa/verify`)
    .send({ mfaToken: first.body.mfaToken, code: authenticator.generate(secret) })
    .expect(200);
  return { ...u, accessToken: res.body.accessToken, refreshToken: res.body.refreshToken };
}
