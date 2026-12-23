import { createHash, randomBytes } from 'node:crypto';
import { API, bearer, Ctx, TestUser } from './helpers';

/** PNG minimal valide (signature + IHDR) suivi d'octets aléatoires : empreinte unique à chaque appel. */
export function png(width = 640, height = 480): Buffer {
  const ihdr = Buffer.alloc(25);
  ihdr.writeUInt32BE(13, 0);
  ihdr.write('IHDR', 4, 'latin1');
  ihdr.writeUInt32BE(width, 8);
  ihdr.writeUInt32BE(height, 12);
  ihdr.set([8, 2, 0, 0, 0], 16);
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    ihdr,
    randomBytes(64),
  ]);
}

export const sha256 = (b: Buffer) => createHash('sha256').update(b).digest('hex');

/** Chemin relatif d'une URL d'envoi locale (http://localhost:3000/api/v1/… → /api/v1/…). */
export const pathOf = (url: string) => new URL(url).pathname;

export function declare(
  ctx: Ctx,
  u: TestUser,
  body: Buffer,
  mimeType = 'image/png',
  purpose = 'LISTING_PHOTO',
) {
  return ctx.http
    .post(`${API}/media/uploads`)
    .set(bearer(u))
    .send({ purpose, mimeType, sizeBytes: body.length, sha256: sha256(body) });
}

/** Parcours complet : déclaration, envoi, contrôle. Renvoie l'identifiant du média prêt. */
export async function uploadPhoto(ctx: Ctx, u: TestUser, body = png()): Promise<string> {
  const d = await declare(ctx, u, body).expect(201);
  await ctx.http.put(pathOf(d.body.upload.url)).set('Content-Type', 'image/png').send(body).expect(200);
  await ctx.http.post(`${API}/media/${d.body.mediaId}/complete`).set(bearer(u)).expect(200);
  return d.body.mediaId;
}

/** Vérification d'identité accordée directement en base (la revue manuelle a son propre test). */
export async function verifyIdentity(ctx: Ctx, userId: string): Promise<void> {
  await ctx.db.verification.create({
    data: { kind: 'IDENTITY', status: 'VERIFIED', userId, providerKey: 'test', decidedAt: new Date() },
  });
}

export function suffix(): string {
  return randomBytes(4).toString('hex');
}
