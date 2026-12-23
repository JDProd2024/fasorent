import { Inject, Injectable, Logger } from '@nestjs/common';
import { ErrorCode, OrgCapability } from '@fasorent/types';
import { ApiError } from '../common/api-error';
import { RequestMeta } from '../common/request-context';
import { AuditService } from '../audit/audit.service';
import { AuthContext } from '../auth/decorators';
import { MediaService } from '../media/media.service';
import { OBJECT_STORAGE, ObjectStorage } from '../media/storage';
import { OrganizationsService } from '../organizations/organizations.service';
import { PrismaService } from '../prisma/prisma.service';

/** Durées de conservation des pièces (§14.2, A-21) : réglables, à confirmer par le juriste. */
export const SETTING_KYC_RETENTION_DAYS = 'kyc.document_retention_days';
export const SETTING_KYC_REFUSED_RETENTION_DAYS = 'kyc.refused_document_retention_days';
export const DEFAULT_KYC_RETENTION_DAYS = 3650; // 10 ans : hypothèse LBC-FT (directive UEMOA), à confirmer
export const DEFAULT_KYC_REFUSED_RETENTION_DAYS = 90;

/**
 * Vérification d'identité et d'entreprise (§8.1). Dépôt par l'utilisateur, revue manuelle en
 * attendant le prestataire KYC, documents toujours privés, consultation journalisée, purge à échéance.
 */
@Injectable()
export class KycService {
  private readonly logger = new Logger(KycService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly media: MediaService,
    private readonly orgs: OrganizationsService,
    private readonly audit: AuditService,
    @Inject(OBJECT_STORAGE) private readonly storage: ObjectStorage,
  ) {}

  async submit(
    auth: AuthContext,
    dto: {
      kind: 'IDENTITY' | 'BUSINESS';
      organizationId?: string;
      documents: { kind: string; mediaId: string }[];
    },
    meta: RequestMeta,
  ) {
    if ((dto.kind === 'BUSINESS') !== Boolean(dto.organizationId))
      throw ApiError.badRequest(ErrorCode.VALIDATION_FAILED, 'BUSINESS avec organizationId, IDENTITY sans');
    if (dto.organizationId)
      await this.orgs.assertCapability(auth, dto.organizationId, OrgCapability.MANAGE_SETTINGS);
    await this.media.assertUsable(
      auth.userId,
      dto.documents.map((d) => d.mediaId),
      ['DOCUMENT'],
    );
    const subject = dto.organizationId ? { organizationId: dto.organizationId } : { userId: auth.userId };
    const open = await this.prisma.verification.findFirst({
      where: { ...subject, kind: dto.kind, status: { in: ['PENDING', 'IN_REVIEW'] } },
    });
    if (open) throw ApiError.conflict(ErrorCode.CONFLICT, 'Une vérification est déjà en cours');
    const v = await this.prisma.verification.create({
      data: {
        kind: dto.kind,
        status: 'PENDING',
        ...subject,
        providerKey: 'manual',
        verificationDocuments: { create: dto.documents.map((d) => ({ kind: d.kind, mediaId: d.mediaId })) },
      },
    });
    await this.audit.log(
      {
        event: 'verification.submitted',
        actorUserId: auth.userId,
        resourceType: 'verification',
        resourceId: v.id,
      },
      meta,
    );
    return { id: v.id, kind: v.kind, status: v.status, createdAt: v.createdAt };
  }

  async mine(auth: AuthContext) {
    const rows = await this.prisma.verification.findMany({
      where: { userId: auth.userId },
      orderBy: { createdAt: 'desc' },
      select: {
        id: true,
        kind: true,
        status: true,
        reason: true,
        decidedAt: true,
        expiresAt: true,
        createdAt: true,
      },
    });
    return rows;
  }

  async queue() {
    return this.prisma.verification.findMany({
      where: { status: { in: ['PENDING', 'IN_REVIEW'] } },
      select: { id: true, kind: true, status: true, userId: true, organizationId: true, createdAt: true },
      orderBy: { createdAt: 'asc' },
      take: 200,
    });
  }

  /** Dossier avec liens signés de courte durée ; chaque consultation est journalisée. */
  async detail(auth: AuthContext, id: string, meta: RequestMeta) {
    const v = await this.prisma.verification.findUnique({
      where: { id },
      include: { verificationDocuments: { include: { media: true } } },
    });
    if (!v) throw ApiError.notFound();
    if (v.userId === auth.userId)
      throw ApiError.forbidden(ErrorCode.CANNOT_MODIFY_SELF, 'Pas de revue de son propre dossier');
    await this.audit.adminAction(
      {
        actorUserId: auth.userId,
        action: 'verification.documents_viewed',
        resourceType: 'verification',
        resourceId: id,
      },
      meta,
    );
    return {
      ...v,
      verificationDocuments: await Promise.all(
        v.verificationDocuments.map(async (d) => ({
          id: d.id,
          kind: d.kind,
          purgeAfter: d.purgeAfter,
          url: d.media.deletedAt ? null : await this.media.signedUrl(d.media),
        })),
      ),
    };
  }

  async review(
    auth: AuthContext,
    id: string,
    dto: { status: 'IN_REVIEW' | 'VERIFIED' | 'REFUSED'; justification: string; expiresAt?: string },
    meta: RequestMeta,
  ) {
    const v = await this.prisma.verification.findUnique({ where: { id } });
    if (!v) throw ApiError.notFound();
    if (v.userId === auth.userId)
      throw ApiError.forbidden(ErrorCode.CANNOT_MODIFY_SELF, 'Impossible de valider sa propre identité');
    if (!['PENDING', 'IN_REVIEW'].includes(v.status))
      throw ApiError.conflict(ErrorCode.INVALID_TRANSITION, `Vérification à l’état ${v.status}`);
    const final = dto.status !== 'IN_REVIEW';
    const days = final
      ? await this.setting(
          dto.status === 'VERIFIED' ? SETTING_KYC_RETENTION_DAYS : SETTING_KYC_REFUSED_RETENTION_DAYS,
          dto.status === 'VERIFIED' ? DEFAULT_KYC_RETENTION_DAYS : DEFAULT_KYC_REFUSED_RETENTION_DAYS,
        )
      : 0;
    await this.prisma.$transaction(async (tx) => {
      await tx.verification.update({
        where: { id },
        data: {
          status: dto.status,
          reviewedById: auth.userId,
          reason: dto.justification,
          ...(final
            ? { decidedAt: new Date(), expiresAt: dto.expiresAt ? new Date(dto.expiresAt) : null }
            : {}),
        },
      });
      if (final)
        await tx.verificationDocument.updateMany({
          where: { verificationId: id },
          data: { purgeAfter: new Date(Date.now() + days * 86_400_000) },
        });
      await this.audit.adminAction(
        {
          actorUserId: auth.userId,
          action: 'verification.review',
          resourceType: 'verification',
          resourceId: id,
          justification: dto.justification,
          after: { status: dto.status },
        },
        meta,
        tx,
      );
    });
    return this.prisma.verification.findUniqueOrThrow({
      where: { id },
      select: { id: true, kind: true, status: true, decidedAt: true, expiresAt: true },
    });
  }

  /** Purge des pièces arrivées à échéance : objet supprimé du stockage, média marqué supprimé. */
  async purgeDue(now = new Date(Date.now())): Promise<number> {
    const due = await this.prisma.verificationDocument.findMany({
      where: { purgeAfter: { lt: now }, media: { deletedAt: null } },
      include: { media: true },
      take: 500,
    });
    for (const d of due) {
      try {
        await this.storage.delete(d.media.storageKey);
        await this.prisma.mediaFile.update({ where: { id: d.mediaId }, data: { deletedAt: now } });
      } catch (e) {
        this.logger.error(`Purge du document ${d.id} : ${(e as Error).message}`);
      }
    }
    // Les vérifications expirées passent à EXPIRED (§8.1).
    await this.prisma.verification.updateMany({
      where: { status: 'VERIFIED', expiresAt: { lt: now } },
      data: { status: 'EXPIRED' },
    });
    return due.length;
  }

  private async setting(key: string, fallback: number): Promise<number> {
    const s = await this.prisma.systemSetting.findFirst({ where: { key, countryCode: null } });
    const n = typeof s?.value === 'number' ? s.value : Number(s?.value);
    return Number.isFinite(n) && n > 0 ? n : fallback;
  }
}
