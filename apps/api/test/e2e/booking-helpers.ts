import { randomBytes } from 'node:crypto';
import { BookingMode, PriceUnit } from '@prisma/client';
import { API, bearer, Ctx, lastCode, TestUser } from './helpers';
import { declare, pathOf, png } from './catalog-helpers';

let seq = 0;
export const key = () => `test-${randomBytes(8).toString('hex')}`;

/** Jour J + n à 08:00 UTC (heure de Ouagadougou). */
export function day(n: number, hour = 8): string {
  const d = new Date();
  d.setUTCHours(hour, 0, 0, 0);
  return new Date(d.getTime() + n * 86_400_000).toISOString();
}

export async function testCategory(
  ctx: Ctx,
  over: {
    allowDirectPayment?: boolean;
    timeGranularity?: 'HOUR' | 'DAY';
    regulationLevel?: 'NONE' | 'REINFORCED';
  } = {},
): Promise<string> {
  const c = await ctx.db.category.create({
    data: {
      slug: `resa-${randomBytes(4).toString('hex')}-${seq++}`,
      allowDirectPayment: over.allowDirectPayment ?? true,
      timeGranularity: over.timeGranularity ?? 'DAY',
      regulationLevel: over.regulationLevel ?? 'NONE',
      categoryTranslations: { create: { locale: 'fr', name: 'Catégorie de test' } },
    },
  });
  return c.id;
}

/** Annonce publiée avec n unités, créée directement en base (la publication a ses propres tests). */
export async function publishedListing(
  ctx: Ctx,
  owner: TestUser,
  categoryId: string,
  over: {
    units?: number;
    bookingMode?: BookingMode;
    price?: number;
    unit?: PriceUnit;
    deposit?: number;
    preparationMinutes?: number;
    ownerDelivery?: boolean;
    partnerDelivery?: boolean;
    policyKey?: string;
  } = {},
): Promise<string> {
  const policy = over.policyKey
    ? await ctx.db.cancellationPolicy.findUniqueOrThrow({ where: { key: over.policyKey } })
    : null;
  const l = await ctx.db.listing.create({
    data: {
      ownerUserId: owner.id,
      categoryId,
      title: `Sono complète ${randomBytes(3).toString('hex')}`,
      description: 'Sonorisation pour cérémonies, enceintes et table de mixage.',
      status: 'PUBLISHED',
      publishedAt: new Date(),
      bookingMode: over.bookingMode ?? 'INSTANT',
      countryCode: 'BF',
      currency: 'XOF',
      basePriceAmount: BigInt(over.price ?? 10_000),
      basePriceUnit: over.unit ?? 'DAY',
      depositAmount: BigInt(over.deposit ?? 0),
      preparationMinutes: over.preparationMinutes ?? 0,
      ownerDeliveryEnabled: over.ownerDelivery ?? false,
      partnerDeliveryEnabled: over.partnerDelivery ?? false,
      cancellationPolicyId: policy?.id,
      city: 'Ouagadougou',
      assets: {
        create: Array.from({ length: over.units ?? 1 }, (_, i) => ({
          inventoryNumber: `U-${String(i + 1).padStart(3, '0')}`,
        })),
      },
    },
  });
  return l.id;
}

export function book(ctx: Ctx, u: TestUser, body: object, idem = key()) {
  return ctx.http.post(`${API}/bookings`).set(bearer(u)).set('Idempotency-Key', idem).send(body);
}

/** Photo de constat ou de preuve (média privé EVIDENCE). */
export async function uploadEvidence(ctx: Ctx, u: TestUser): Promise<string> {
  const body = png();
  const d = await declare(ctx, u, body, 'image/png', 'EVIDENCE').expect(201);
  await ctx.http.put(pathOf(d.body.upload.url)).set('Content-Type', 'image/png').send(body).expect(200);
  await ctx.http.post(`${API}/media/${d.body.mediaId}/complete`).set(bearer(u)).expect(200);
  return d.body.mediaId;
}

export async function signContract(ctx: Ctx, u: TestUser, bookingId: string): Promise<void> {
  await ctx.http.post(`${API}/bookings/${bookingId}/contract/code`).set(bearer(u)).expect(204);
  await ctx.http
    .post(`${API}/bookings/${bookingId}/contract/sign`)
    .set(bearer(u))
    .send({ code: lastCode(ctx, u.phone) })
    .expect(200);
}
