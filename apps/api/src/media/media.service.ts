import { createHash, randomUUID } from 'node:crypto';
import { Inject, Injectable, Logger } from '@nestjs/common';
import { MediaFile, MediaPurpose, Prisma } from '@prisma/client';
import { ErrorCode, MEDIA_LIMITS, Permission } from '@fasorent/types';
import { ApiError } from '../common/api-error';
import { RequestMeta } from '../common/request-context';
import { AuditService } from '../audit/audit.service';
import { AuthContext } from '../auth/decorators';
import { PrismaService } from '../prisma/prisma.service';
import { RbacService } from '../rbac/rbac.service';
import { CreateUploadDto } from './dto';
import { MEDIA_SCANNER, MediaScanner } from './scanner';
import { VARIANT_MIMES, VARIANT_WIDTHS, VariantName, variantKey, webpVariants } from './variants';
import { EXTENSIONS, imageDimensions, sniffMime } from './sniff';
import { OBJECT_STORAGE, ObjectStorage } from './storage';

const UPLOAD_TTL_SEC = 15 * 60;
const PENDING_PER_DAY = 100;
const PRIVATE_URL_TTL_SEC = 5 * 60;

/**
 * Médias (§3.4, A-06) : 1) l'API enregistre l'intention et présigne l'envoi ; 2) le client envoie
 * directement au stockage ; 3) l'API contrôle taille, empreinte, type réel et antivirus avant de
 * déclarer le média utilisable. Un média non contrôlé n'est jamais servi publiquement.
 */
@Injectable()
export class MediaService {
  private readonly logger = new Logger(MediaService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly rbac: RbacService,
    private readonly audit: AuditService,
    @Inject(OBJECT_STORAGE) private readonly storage: ObjectStorage,
    @Inject(MEDIA_SCANNER) private readonly scanner: MediaScanner,
  ) {}

  async createUpload(auth: AuthContext, dto: CreateUploadDto) {
    const limits = MEDIA_LIMITS[dto.purpose];
    if (!(limits.mimeTypes as readonly string[]).includes(dto.mimeType)) {
      throw ApiError.badRequest(
        ErrorCode.MEDIA_TYPE_NOT_ALLOWED,
        `Types acceptés : ${limits.mimeTypes.join(', ')}`,
      );
    }
    if (dto.sizeBytes > limits.maxBytes) {
      throw ApiError.badRequest(
        ErrorCode.MEDIA_TOO_LARGE,
        `Taille maximale : ${Math.round(limits.maxBytes / 1024 / 1024)} Mo`,
        { maxBytes: limits.maxBytes },
      );
    }
    if (
      dto.purpose === 'LISTING_VIDEO' &&
      dto.durationSec &&
      dto.durationSec > MEDIA_LIMITS.LISTING_VIDEO.maxDurationSec
    ) {
      throw ApiError.badRequest(ErrorCode.MEDIA_TOO_LARGE, 'Vidéo de 60 secondes au plus');
    }
    const pending = await this.prisma.mediaFile.count({
      where: {
        ownerUserId: auth.userId,
        uploadedAt: null,
        createdAt: { gte: new Date(Date.now() - 86_400_000) },
      },
    });
    if (pending >= PENDING_PER_DAY)
      throw ApiError.tooMany(ErrorCode.MEDIA_LIMIT_REACHED, 'Trop de téléversements en attente');

    const visibility = dto.purpose === 'DOCUMENT' || dto.purpose === 'EVIDENCE' ? 'PRIVATE' : 'PUBLIC';
    const now = new Date();
    const key = `${visibility.toLowerCase()}/${dto.purpose.toLowerCase()}/${now.getUTCFullYear()}/${String(now.getUTCMonth() + 1).padStart(2, '0')}/${randomUUID()}.${EXTENSIONS[dto.mimeType]}`;
    const media = await this.prisma.mediaFile.create({
      data: {
        ownerUserId: auth.userId,
        visibility,
        purpose: dto.purpose,
        storageKey: key,
        mimeType: dto.mimeType,
        sizeBytes: dto.sizeBytes,
        sha256: dto.sha256,
        durationSec: dto.durationSec,
      },
    });
    const upload = await this.storage.presignUpload(
      key,
      { mimeType: dto.mimeType, sizeBytes: dto.sizeBytes, sha256Hex: dto.sha256 },
      UPLOAD_TTL_SEC,
    );
    return { mediaId: media.id, upload };
  }

  /**
   * Enregistre un document produit par le serveur (contrat, rapport) : privé, contrôlé d'office
   * puisqu'il ne vient pas d'un utilisateur, avec son empreinte SHA-256.
   */
  async storeGenerated(
    ownerUserId: string,
    body: Buffer,
    mimeType: 'application/pdf' | 'text/csv',
    db: Prisma.TransactionClient | PrismaService = this.prisma,
  ): Promise<MediaFile> {
    const now = new Date();
    const ext = mimeType === 'application/pdf' ? 'pdf' : 'csv';
    const key = `private/generated/${now.getUTCFullYear()}/${String(now.getUTCMonth() + 1).padStart(2, '0')}/${randomUUID()}.${ext}`;
    await this.storage.put(key, body, mimeType);
    return db.mediaFile.create({
      data: {
        ownerUserId,
        visibility: 'PRIVATE',
        purpose: 'DOCUMENT',
        storageKey: key,
        mimeType,
        sizeBytes: body.length,
        sha256: createHash('sha256').update(body).digest('hex'),
        scanStatus: 'CLEAN',
        uploadedAt: now,
      },
    });
  }

  /** Lecture serveur d'un document stocké (vérification d'empreinte d'un contrat). */
  async read(media: MediaFile): Promise<Buffer> {
    const chunks: Buffer[] = [];
    for await (const c of await this.storage.readStream(media.storageKey)) chunks.push(c as Buffer);
    return Buffer.concat(chunks);
  }

  /** URL signée courte d'un média privé, après contrôle d'accès par l'appelant. */
  signedUrl(media: MediaFile): Promise<string> {
    return this.storage.signedGetUrl(media.storageKey, PRIVATE_URL_TTL_SEC);
  }

  async complete(auth: AuthContext, id: string, meta: RequestMeta) {
    const media = await this.ownMedia(auth, id);
    if (media.uploadedAt) return this.view(media, true);

    const stored = await this.storage.head(media.storageKey);
    if (!stored)
      throw ApiError.badRequest(
        ErrorCode.MEDIA_NOT_UPLOADED,
        'Fichier non reçu : envoyez-le d’abord à l’URL fournie',
      );
    if (stored.sizeBytes !== media.sizeBytes || (stored.sha256Hex && stored.sha256Hex !== media.sha256)) {
      return this.reject(media, 'taille ou empreinte différente de la déclaration', meta);
    }
    const head = await this.storage.readStart(media.storageKey, 128 * 1024);
    const real = sniffMime(head);
    if (real !== media.mimeType)
      return this.reject(media, `type réel ${real ?? 'inconnu'} au lieu de ${media.mimeType}`, meta);

    const verdict = await this.scanner.scan(await this.storage.readStream(media.storageKey));
    if (!verdict.clean) return this.reject(media, `antivirus : ${verdict.signature}`, meta);

    const dims = media.mimeType.startsWith('image/') ? imageDimensions(head) : null;
    const variants = await this.makeVariants(media);
    const done = await this.prisma.mediaFile.update({
      where: { id },
      data: {
        uploadedAt: new Date(),
        scanStatus: 'CLEAN',
        width: dims?.width,
        height: dims?.height,
        ...(variants ? { variants } : {}),
      },
    });
    return this.view(done, true);
  }

  /**
   * Dérivés WebP des photos publiques, après l'antivirus. Un échec (image indécodable, trop grande) ne bloque
   * pas le média : l'original reste servi.
   */
  private async makeVariants(media: MediaFile): Promise<Record<VariantName, string> | null> {
    if (media.visibility !== 'PUBLIC' || !VARIANT_MIMES.includes(media.mimeType)) return null;
    try {
      const chunks: Buffer[] = [];
      for await (const c of await this.storage.readStream(media.storageKey)) chunks.push(c as Buffer);
      const built = await webpVariants(Buffer.concat(chunks));
      const keys = {} as Record<VariantName, string>;
      for (const name of Object.keys(VARIANT_WIDTHS) as VariantName[]) {
        keys[name] = variantKey(media.storageKey, name);
        await this.storage.put(keys[name], built[name], 'image/webp');
      }
      return keys;
    } catch (e) {
      this.logger.warn(`dérivés non produits pour ${media.id} : ${String(e)}`);
      return null;
    }
  }

  /** URL publiques des dérivés WebP (vides si le média n'en a pas). */
  variantUrls(media: MediaFile): Partial<Record<VariantName, string>> {
    if (media.visibility !== 'PUBLIC' || media.scanStatus !== 'CLEAN' || media.deletedAt || !media.variants)
      return {};
    const keys = media.variants as Partial<Record<VariantName, string>>;
    return Object.fromEntries(
      Object.entries(keys).map(([name, key]) => [name, this.storage.publicUrl(key as string)]),
    );
  }

  async get(auth: AuthContext, id: string) {
    const media = await this.prisma.mediaFile.findFirst({ where: { id, deletedAt: null } });
    if (!media) throw ApiError.notFound('Média introuvable');
    const own = media.ownerUserId === auth.userId;
    if (!own && !(await this.canReadAll(auth))) throw ApiError.notFound('Média introuvable');
    return this.view(media, true);
  }

  async remove(auth: AuthContext, id: string): Promise<void> {
    const media = await this.ownMedia(auth, id);
    const used = await this.prisma.listingMedia.count({
      where: { mediaId: id, listing: { deletedAt: null } },
    });
    if (used)
      throw ApiError.conflict(ErrorCode.CONFLICT, 'Média utilisé par une annonce : retirez-le d’abord');
    await this.prisma.mediaFile.update({ where: { id }, data: { deletedAt: new Date() } });
    const keys = [media.storageKey, ...Object.values((media.variants ?? {}) as Record<string, string>)];
    for (const key of keys)
      await this.storage.delete(key).catch((e) => this.logger.warn(`suppression du stockage échouée : ${e}`));
  }

  /** Médias prêts à être rattachés : appartenant au compte, reçus, propres, de l'usage attendu. */
  async assertUsable(ownerUserId: string, ids: string[], purposes: MediaPurpose[]): Promise<MediaFile[]> {
    const rows = await this.prisma.mediaFile.findMany({
      where: { id: { in: ids }, ownerUserId, deletedAt: null },
    });
    for (const id of ids) {
      const m = rows.find((r) => r.id === id);
      if (!m || !purposes.includes(m.purpose)) throw ApiError.notFound(`Média ${id} introuvable`);
      if (!m.uploadedAt || m.scanStatus !== 'CLEAN')
        throw ApiError.badRequest(ErrorCode.MEDIA_NOT_READY, `Média ${id} pas encore contrôlé`);
    }
    return rows;
  }

  /** URL de diffusion : publique (CDN) pour un média public contrôlé, signée et courte sinon. */
  async url(media: MediaFile, forOwner: boolean): Promise<string | null> {
    if (media.scanStatus !== 'CLEAN' || media.deletedAt) return null;
    if (media.visibility === 'PUBLIC') return this.storage.publicUrl(media.storageKey);
    return forOwner ? this.storage.signedGetUrl(media.storageKey, PRIVATE_URL_TTL_SEC) : null;
  }

  private async view(media: MediaFile, forOwner: boolean) {
    return {
      id: media.id,
      purpose: media.purpose,
      mimeType: media.mimeType,
      sizeBytes: media.sizeBytes,
      width: media.width,
      height: media.height,
      durationSec: media.durationSec,
      status: media.scanStatus === 'REJECTED' ? 'REJECTED' : media.uploadedAt ? 'READY' : 'PENDING_UPLOAD',
      rejectReason: media.rejectReason,
      url: await this.url(media, forOwner),
      variants: this.variantUrls(media),
      createdAt: media.createdAt,
    };
  }

  private async reject(media: MediaFile, reason: string, meta: RequestMeta): Promise<never> {
    await this.prisma.mediaFile.update({
      where: { id: media.id },
      data: { scanStatus: 'REJECTED', rejectReason: reason },
    });
    await this.storage.delete(media.storageKey).catch(() => undefined);
    await this.audit.log(
      {
        event: 'media.rejected',
        actorUserId: media.ownerUserId,
        resourceType: 'media',
        resourceId: media.id,
        metadata: { reason },
      },
      meta,
    );
    throw ApiError.badRequest(ErrorCode.MEDIA_CONTENT_MISMATCH, `Fichier refusé : ${reason}`);
  }

  private async ownMedia(auth: AuthContext, id: string): Promise<MediaFile> {
    const media = await this.prisma.mediaFile.findFirst({
      where: { id, ownerUserId: auth.userId, deletedAt: null },
    });
    if (!media) throw ApiError.notFound('Média introuvable');
    if (media.scanStatus === 'REJECTED')
      throw ApiError.badRequest(ErrorCode.MEDIA_CONTENT_MISMATCH, `Fichier refusé : ${media.rejectReason}`);
    return media;
  }

  private async canReadAll(auth: AuthContext): Promise<boolean> {
    const access = await this.rbac.access(auth.userId);
    return this.rbac.check(access, Permission.LISTINGS_MODERATE, auth.mfa) === 'granted';
  }
}
