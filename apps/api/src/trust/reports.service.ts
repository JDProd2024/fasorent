import { Injectable } from '@nestjs/common';
import { ReportTarget } from '@prisma/client';
import { ErrorCode, Permission } from '@fasorent/types';
import { AdminService } from '../admin/admin.service';
import { ApiError } from '../common/api-error';
import { RequestMeta } from '../common/request-context';
import { AuditService } from '../audit/audit.service';
import { emitEvent } from '../audit/outbox';
import { AuthContext } from '../auth/decorators';
import { ListingsService } from '../listings/listings.service';
import { PrismaService } from '../prisma/prisma.service';
import { RbacService } from '../rbac/rbac.service';

/**
 * Signalements (§8.2, §8.3) et décisions de modération motivées. Chaque décision crée une
 * action de modération et une entrée du journal d'administration.
 */
@Injectable()
export class ReportsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly listings: ListingsService,
    private readonly admin: AdminService,
    private readonly rbac: RbacService,
    private readonly audit: AuditService,
  ) {}

  async create(
    auth: AuthContext,
    dto: { targetType: ReportTarget; targetId: string; reason: string; details?: string },
  ) {
    const owner = await this.ownerOf(dto.targetType, dto.targetId, auth.userId);
    if (owner === auth.userId)
      throw ApiError.unprocessable(ErrorCode.VALIDATION_FAILED, 'On ne signale pas son propre contenu');
    const open = await this.prisma.report.findFirst({
      where: {
        reporterUserId: auth.userId,
        targetType: dto.targetType,
        targetId: dto.targetId,
        status: { in: ['OPEN', 'IN_REVIEW'] },
      },
    });
    if (open) throw ApiError.conflict(ErrorCode.CONFLICT, 'Signalement déjà en cours de traitement');
    const r = await this.prisma.report.create({ data: { reporterUserId: auth.userId, ...dto } });
    return { id: r.id, status: r.status };
  }

  async queue(status?: string) {
    const rows = await this.prisma.report.findMany({
      where: { status: (status as never) ?? { in: ['OPEN', 'IN_REVIEW'] } },
      orderBy: { createdAt: 'asc' },
      take: 200,
    });
    // Nombre de signalements par cible, pour traiter d'abord les plus signalées.
    const counts = await this.prisma.report.groupBy({
      by: ['targetType', 'targetId'],
      where: { status: { in: ['OPEN', 'IN_REVIEW'] } },
      _count: true,
    });
    return rows.map((r) => ({
      ...r,
      sameTarget: counts.find((c) => c.targetType === r.targetType && c.targetId === r.targetId)?._count ?? 1,
    }));
  }

  async decide(
    auth: AuthContext,
    id: string,
    action: 'DISMISS' | 'HIDE' | 'SUSPEND' | 'WARN',
    justification: string,
    meta: RequestMeta,
  ) {
    const report = await this.prisma.report.findUnique({ where: { id } });
    if (!report) throw ApiError.notFound('Signalement introuvable');
    if (!['OPEN', 'IN_REVIEW'].includes(report.status))
      throw ApiError.conflict(ErrorCode.INVALID_TRANSITION, 'Signalement déjà traité');
    const owner = await this.ownerOf(report.targetType, report.targetId, auth.userId);
    if (owner === auth.userId)
      throw ApiError.forbidden(ErrorCode.CANNOT_MODIFY_SELF, 'Conflit d’intérêts : contenu vous appartenant');
    const t = report.targetType;
    if (action === 'HIDE') {
      if (t === 'MESSAGE')
        await this.prisma.message.update({ where: { id: report.targetId }, data: { moderation: 'HIDDEN' } });
      else if (t === 'REVIEW')
        await this.prisma.review.update({ where: { id: report.targetId }, data: { status: 'HIDDEN' } });
      else if (t === 'LISTING')
        await this.listings.moderate(auth, report.targetId, 'suspend', justification, meta);
      else
        throw ApiError.unprocessable(
          ErrorCode.VALIDATION_FAILED,
          'Un compte se suspend, il ne se masque pas',
        );
    } else if (action === 'SUSPEND') {
      if (t === 'LISTING')
        await this.listings.moderate(auth, report.targetId, 'suspend', justification, meta);
      else {
        // Suspendre un compte exige la permission dédiée, en plus du traitement des signalements.
        if (
          this.rbac.check(await this.rbac.access(auth.userId), Permission.USERS_SUSPEND, auth.mfa) !==
          'granted'
        )
          throw ApiError.forbidden(ErrorCode.FORBIDDEN, 'Permission users.suspend requise');
        await this.admin.setStatus(auth, owner, 'SUSPENDED', justification, meta);
      }
    }
    const kind =
      action === 'DISMISS' ? null : action === 'HIDE' ? 'HIDE' : action === 'SUSPEND' ? 'SUSPEND' : 'WARN';
    await this.prisma.$transaction(async (tx) => {
      await tx.report.update({
        where: { id },
        data: {
          status: action === 'DISMISS' ? 'DISMISSED' : 'ACTIONED',
          handledById: auth.userId,
          handledAt: new Date(),
        },
      });
      if (kind) {
        await tx.moderationAction.create({
          data: {
            moderatorId: auth.userId,
            targetType: t,
            targetId: report.targetId,
            action: kind,
            reason: justification,
            reportId: id,
          },
        });
        // Les autres signalements de la même cible sont clos par la même décision.
        await tx.report.updateMany({
          where: {
            targetType: t,
            targetId: report.targetId,
            status: { in: ['OPEN', 'IN_REVIEW'] },
            id: { not: id },
          },
          data: { status: 'ACTIONED', handledById: auth.userId, handledAt: new Date() },
        });
      }
      if (action === 'WARN')
        await emitEvent(tx, {
          aggregateType: 'report',
          aggregateId: id,
          type: 'moderation.warned',
          payload: { subjectUserId: owner, targetType: t },
        });
      await this.audit.adminAction(
        {
          actorUserId: auth.userId,
          action: `report.${action.toLowerCase()}`,
          resourceType: t.toLowerCase(),
          resourceId: report.targetId,
          justification,
        },
        meta,
        tx,
      );
    });
    return this.prisma.report.findUniqueOrThrow({ where: { id } });
  }

  /** Auteur ou titulaire du contenu signalé (404 si la cible n'existe pas ou n'est pas visible). */
  private async ownerOf(t: ReportTarget, id: string, viewer: string): Promise<string> {
    if (t === 'USER') {
      const u = await this.prisma.user.findFirst({ where: { id, deletedAt: null } });
      if (u) return u.id;
    } else if (t === 'LISTING') {
      const l = await this.prisma.listing.findFirst({ where: { id, deletedAt: null } });
      if (l) return l.ownerUserId;
    } else if (t === 'REVIEW') {
      const r = await this.prisma.review.findUnique({ where: { id } });
      if (r) return r.authorUserId;
    } else {
      // Un message ne se signale que par un membre de la conversation (ou par la modération).
      const m = await this.prisma.message.findUnique({
        where: { id },
        include: { conversation: { include: { conversationMembers: true } } },
      });
      const allowed =
        m &&
        (m.conversation.conversationMembers.some((c) => c.userId === viewer) ||
          (await this.isModerator(viewer)));
      if (m && allowed) return m.senderUserId;
    }
    throw ApiError.notFound('Contenu introuvable');
  }

  private async isModerator(userId: string) {
    return (await this.rbac.access(userId)).grants.has(Permission.REPORTS_HANDLE);
  }
}
