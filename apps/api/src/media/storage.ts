import { createHash, createHmac, timingSafeEqual } from 'node:crypto';
import { createReadStream, createWriteStream } from 'node:fs';
import { mkdir, open, rename, rm, stat, writeFile } from 'node:fs/promises';
import { dirname, resolve, sep } from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import {
  GetObjectCommand,
  HeadObjectCommand,
  DeleteObjectCommand,
  PutObjectCommand,
  S3Client,
} from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { Env } from '../config/env';

export interface UploadSpec {
  mimeType: string;
  sizeBytes: number;
  sha256Hex: string;
}

export interface PresignedUpload {
  url: string;
  method: 'PUT';
  headers: Record<string, string>;
  expiresAt: string;
}

/**
 * Stockage objet derrière une interface (§11.4). Le client téléverse directement vers le stockage
 * avec une URL présignée qui impose taille, type et empreinte : l'API ne fait pas transiter les octets.
 */
export interface ObjectStorage {
  presignUpload(key: string, spec: UploadSpec, ttlSec: number): Promise<PresignedUpload>;
  /** Taille et empreinte SHA-256 (hex) de l'objet stocké, ou null s'il n'existe pas. */
  head(key: string): Promise<{ sizeBytes: number; sha256Hex: string | null } | null>;
  readStart(key: string, bytes: number): Promise<Buffer>;
  readStream(key: string): Promise<Readable>;
  /** Écriture par le serveur d'un document qu'il a lui-même produit (contrat PDF…). */
  put(key: string, body: Buffer, mimeType: string): Promise<void>;
  delete(key: string): Promise<void>;
  publicUrl(key: string): string;
  signedGetUrl(key: string, ttlSec: number): Promise<string>;
}

export const OBJECT_STORAGE = Symbol('OBJECT_STORAGE');

// ───────────────────────────── S3 (production) ─────────────────────────────

export class S3Storage implements ObjectStorage {
  private readonly client: S3Client;
  private readonly bucket: string;

  constructor(private readonly env: Env) {
    this.bucket = env.S3_BUCKET!;
    this.client = new S3Client({
      region: env.S3_REGION,
      endpoint: env.S3_ENDPOINT,
      forcePathStyle: env.S3_FORCE_PATH_STYLE,
      credentials: { accessKeyId: env.S3_ACCESS_KEY_ID!, secretAccessKey: env.S3_SECRET_ACCESS_KEY! },
    });
  }

  async presignUpload(key: string, spec: UploadSpec, ttlSec: number): Promise<PresignedUpload> {
    const checksum = Buffer.from(spec.sha256Hex, 'hex').toString('base64');
    const cmd = new PutObjectCommand({
      Bucket: this.bucket,
      Key: key,
      ContentType: spec.mimeType,
      ContentLength: spec.sizeBytes,
      ChecksumSHA256: checksum,
    });
    const url = await getSignedUrl(this.client, cmd, {
      expiresIn: ttlSec,
      signableHeaders: new Set(['content-type', 'content-length', 'x-amz-checksum-sha256']),
    });
    return {
      url,
      method: 'PUT',
      headers: {
        'Content-Type': spec.mimeType,
        'Content-Length': String(spec.sizeBytes),
        'x-amz-checksum-sha256': checksum,
      },
      expiresAt: new Date(Date.now() + ttlSec * 1000).toISOString(),
    };
  }

  async head(key: string) {
    try {
      const r = await this.client.send(
        new HeadObjectCommand({ Bucket: this.bucket, Key: key, ChecksumMode: 'ENABLED' }),
      );
      return {
        sizeBytes: Number(r.ContentLength ?? 0),
        sha256Hex: r.ChecksumSHA256 ? Buffer.from(r.ChecksumSHA256, 'base64').toString('hex') : null,
      };
    } catch (e) {
      if ((e as { $metadata?: { httpStatusCode?: number } }).$metadata?.httpStatusCode === 404) return null;
      throw e;
    }
  }

  async readStart(key: string, bytes: number): Promise<Buffer> {
    const r = await this.client.send(
      new GetObjectCommand({ Bucket: this.bucket, Key: key, Range: `bytes=0-${bytes - 1}` }),
    );
    return Buffer.from(await r.Body!.transformToByteArray());
  }

  async readStream(key: string): Promise<Readable> {
    const r = await this.client.send(new GetObjectCommand({ Bucket: this.bucket, Key: key }));
    return r.Body as Readable;
  }

  async put(key: string, body: Buffer, mimeType: string): Promise<void> {
    await this.client.send(
      new PutObjectCommand({
        Bucket: this.bucket,
        Key: key,
        Body: body,
        ContentType: mimeType,
        ChecksumSHA256: createHash('sha256').update(body).digest('base64'),
      }),
    );
  }

  async delete(key: string): Promise<void> {
    await this.client.send(new DeleteObjectCommand({ Bucket: this.bucket, Key: key }));
  }

  publicUrl(key: string): string {
    return `${this.env.MEDIA_PUBLIC_BASE_URL!.replace(/\/$/, '')}/${key}`;
  }

  signedGetUrl(key: string, ttlSec: number): Promise<string> {
    return getSignedUrl(this.client, new GetObjectCommand({ Bucket: this.bucket, Key: key }), {
      expiresIn: ttlSec,
    });
  }
}

// ──────────────────── Local (développement et tests uniquement) ────────────────────

interface LocalToken {
  k: string; // clé
  op: 'put' | 'get';
  exp: number;
  size?: number;
  sha?: string;
  mime?: string;
}

/**
 * Imite un stockage objet sur disque : les URL « présignées » pointent vers l'API
 * (PUT /media/local/:token), signées en HMAC avec les mêmes contrôles que S3.
 */
export class LocalStorage implements ObjectStorage {
  readonly root: string;

  constructor(private readonly env: Env) {
    this.root = resolve(env.STORAGE_LOCAL_DIR);
  }

  path(key: string): string {
    const p = resolve(this.root, key);
    if (!p.startsWith(this.root + sep)) throw new Error('Clé de stockage invalide');
    return p;
  }

  sign(t: LocalToken): string {
    const body = Buffer.from(JSON.stringify(t)).toString('base64url');
    return `${body}.${createHmac('sha256', this.env.JWT_ACCESS_SECRET).update(`local-storage:${body}`).digest('base64url')}`;
  }

  verify(token: string, op: LocalToken['op']): LocalToken | null {
    const [body, sig] = token.split('.');
    if (!body || !sig) return null;
    const expected = createHmac('sha256', this.env.JWT_ACCESS_SECRET)
      .update(`local-storage:${body}`)
      .digest();
    const given = Buffer.from(sig, 'base64url');
    if (given.length !== expected.length || !timingSafeEqual(given, expected)) return null;
    const t = JSON.parse(Buffer.from(body, 'base64url').toString()) as LocalToken;
    return t.op === op && t.exp > Date.now() ? t : null;
  }

  async presignUpload(key: string, spec: UploadSpec, ttlSec: number): Promise<PresignedUpload> {
    const exp = Date.now() + ttlSec * 1000;
    const token = this.sign({
      k: key,
      op: 'put',
      exp,
      size: spec.sizeBytes,
      sha: spec.sha256Hex,
      mime: spec.mimeType,
    });
    return {
      url: `${this.env.PUBLIC_API_URL}/api/v1/media/local/${token}`,
      method: 'PUT',
      headers: { 'Content-Type': spec.mimeType, 'Content-Length': String(spec.sizeBytes) },
      expiresAt: new Date(exp).toISOString(),
    };
  }

  /** Reçoit le corps d'un PUT local : refuse dès que la taille ou, à la fin, l'empreinte diffère. */
  async receive(
    token: string,
    mime: string | undefined,
    body: Readable,
  ): Promise<'ok' | 'forbidden' | 'mismatch'> {
    const t = this.verify(token, 'put');
    if (!t) return 'forbidden';
    if (mime !== t.mime) return 'mismatch';
    const dest = this.path(t.k);
    await mkdir(dirname(dest), { recursive: true });
    const tmp = `${dest}.part`;
    const hash = createHash('sha256');
    let size = 0;
    try {
      await pipeline(
        body,
        async function* (src: AsyncIterable<Buffer>) {
          for await (const chunk of src) {
            size += chunk.length;
            if (size > t.size!) throw new Error('trop grand');
            hash.update(chunk);
            yield chunk;
          }
        },
        createWriteStream(tmp),
      );
    } catch {
      await rm(tmp, { force: true });
      return 'mismatch';
    }
    if (size !== t.size || hash.digest('hex') !== t.sha) {
      await rm(tmp, { force: true });
      return 'mismatch';
    }
    await rename(tmp, dest);
    return 'ok';
  }

  async head(key: string) {
    try {
      const s = await stat(this.path(key));
      const hash = createHash('sha256');
      await pipeline(createReadStream(this.path(key)), hash);
      return { sizeBytes: s.size, sha256Hex: hash.digest('hex') };
    } catch {
      return null;
    }
  }

  async readStart(key: string, bytes: number): Promise<Buffer> {
    const fh = await open(this.path(key), 'r');
    try {
      const buf = Buffer.alloc(bytes);
      const { bytesRead } = await fh.read(buf, 0, bytes, 0);
      return buf.subarray(0, bytesRead);
    } finally {
      await fh.close();
    }
  }

  async readStream(key: string): Promise<Readable> {
    return createReadStream(this.path(key));
  }

  async put(key: string, body: Buffer): Promise<void> {
    const dest = this.path(key);
    await mkdir(dirname(dest), { recursive: true });
    await writeFile(dest, body);
  }

  async delete(key: string): Promise<void> {
    await rm(this.path(key), { force: true });
  }

  publicUrl(key: string): string {
    return `${this.env.PUBLIC_API_URL}/api/v1/media/local/${this.sign({ k: key, op: 'get', exp: Number.MAX_SAFE_INTEGER })}`;
  }

  async signedGetUrl(key: string, ttlSec: number): Promise<string> {
    return `${this.env.PUBLIC_API_URL}/api/v1/media/local/${this.sign({ k: key, op: 'get', exp: Date.now() + ttlSec * 1000 })}`;
  }
}
