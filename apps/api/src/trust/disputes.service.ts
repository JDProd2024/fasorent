import { Injectable } from '@nestjs/common';
import { DisputeOutcome } from '@prisma/client';
import { ErrorCode, Permission } from '@fasorent/types';
import { ApiError } from '../common/api-error';
import { RequestMeta } from '../common/request-context';
import { AuditService } from '../audit/audit.service';
import { emitEvent } from '../audit/outbox';
import { AuthContext } from '../auth/decorators';
import { BookingsService, json } from '../bookings/bookings.service';
import { PaymentsService } from '../finance/payments.service';
import { MediaService } from '../media/media.service';
import { PrismaService } from '../prisma/prisma.service';
import { RbacService } from '../rbac/rbac.service';

/** Délai pour ouvrir un litige après la fin de la location. */
export const DISPUTE_WINDOW_DAYS = 7;
const CLOSED = ['DECIDED', 'CLOSED'];

/**
 * Litiges (§8.4) : type, description, preuves, échanges, agent assigné, statut, décision motivée,
 * historique et notifications. Les preuves sont en ajout seul : la base refuse toute modification,
 * et l'API n'offre aucune route pour en changer une.
 */
@Injectable()
export class DisputesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly bookings: BookingsService,
    private readonly payments: PaymentsService,
    private readonly media: MediaService,
    private readonly rbac: RbacService,
    private readonly audit: AuditService,
  ) {}

  async open(
    auth: AuthContext,
    bookingId: string,
    dto: { type: string; description: string; mediaIds?: string[] },
    meta: RequestMeta,
  ) {
    const { booking, role } = await this.bookings.loadParty(auth, bookingId);
    if (
      booking.status === 'COMPLETED' &&
      booking.endsAt.getTime() + DISPUTE_WINDOW_DAYS * 86_400_000 < Date.now()
    )
      throw ApiError.unprocessable(
        ErrorCode.DISPUTE_INVALID,
        `Délai de ${DISPUTE_WINDOW_DAYS} jours après la location dépassé`,
      );
    const media = dto.mediaIds?.length
      ? await this.media.assertUsable(auth.userId, dto.mediaIds, ['EVIDENCE'])
      : [];
    const d = await this.prisma.$transaction(async (tx) => {
      // Transition partagée : ACTIVE, OVERDUE ou COMPLETED → DISPUTED (409 sinon).
      await this.bookings.moveIn(tx, booking, 'dispute', role, auth.userId, 'DISPUTED', {}, dto.type);
      const dispute = await tx.dispute.create({
        data: { bookingId, openedById: auth.userId, type: dto.type, description: dto.description },
      });
      for (const m of media)
        await tx.disputeEvidence.create({
          data: { disputeId: dispute.id, submittedById: auth.userId, mediaId: m.id, sha256: m.sha256 },
        });
      return dispute;
    });
    await this.audit.log(
      { event: 'dispute.opened', actorUserId: auth.userId, resourceType: 'dispute', resourceId: d.id },
      meta,
    );
    return this.view(auth, d.id);
  }

  async view(auth: AuthContext, id: string) {
    const { dispute, agent } = await this.access(auth, id);
    const full = await this.prisma.dispute.findUniqueOrThrow({
      where: { id: dispute.id },
      include: {
        disputeEvidence: { orderBy: { createdAt: 'asc' }, include: { media: true } },
        disputeMessages: { where: agent ? {} : { isInternal: false }, orderBy: { createdAt: 'asc' } },
        booking: {
          select: {
            reference: true,
            renterUserId: true,
            ownerUserId: true,
            status: true,
            currency: true,
            totalAmount: true,
            depositAmount: true,
          },
        },
      },
    });
    const evidence = await Promise.all(
      full.disputeEvidence.map(async (e) => ({
        id: e.id,
        submittedById: e.submittedById,
        description: e.description,
        sha256: e.sha256,
        createdAt: e.createdAt,
        url: e.media ? await this.media.signedUrl(e.media) : null,
      })),
    );
    return json({
      id: full.id,
      bookingId: full.bookingId,
      booking: full.booking,
      type: full.type,
      description: full.description,
      status: full.status,
      openedById: full.openedById,
      assignedAgentId: full.assignedAgentId,
      outcome: full.outcome,
      decisionText: full.decisionText,
      decidedAt: full.decidedAt,
      createdAt: full.createdAt,
      evidence,
      messages: full.disputeMessages.map((m) => ({
        id: m.id,
        authorUserId: m.authorUserId,
        body: m.body,
        internal: m.isInternal,
        createdAt: m.createdAt,
      })),
    });
  }

  async addEvidence(auth: AuthContext, id: string, dto: { mediaId?: string; description?: string }) {
    const { dispute } = await this.access(auth, id);
    if (CLOSED.includes(dispute.status)) throw ApiError.conflict(ErrorCode.DISPUTE_INVALID, 'Litige clos');
    if (!dto.mediaId && !dto.description)
      throw ApiError.badRequest(ErrorCode.VALIDATION_FAILED, 'Fichier ou description requis');
    const [m] = dto.mediaId ? await this.media.assertUsable(auth.userId, [dto.mediaId], ['EVIDENCE']) : [];
    await this.prisma.disputeEvidence.create({
      data: {
        disputeId: id,
        submittedById: auth.userId,
        mediaId: m?.id,
        sha256: m?.sha256,
        description: dto.description,
      },
    });
    if (dispute.status === 'AWAITING_INFO')
      await this.prisma.dispute.update({ where: { id }, data: { status: 'IN_REVIEW' } });
    return this.view(auth, id);
  }

  async message(auth: AuthContext, id: string, dto: { body: string; internal?: boolean }) {
    const { dispute, agent } = await this.access(auth, id);
    if (dispute.status === 'CLOSED') throw ApiError.conflict(ErrorCode.DISPUTE_INVALID, 'Litige clos');
    if (dto.internal && !agent)
      throw ApiError.forbidden(ErrorCode.FORBIDDEN, 'Notes internes réservées aux agents');
    await this.prisma.disputeMessage.create({
      data: { disputeId: id, authorUserId: auth.userId, body: dto.body, isInternal: Boolean(dto.internal) },
    });
    return this.view(auth, id);
  }

  // ───────────────────────────── Agents ─────────────────────────────

  async queue(status?: string) {
    return this.prisma.dispute.findMany({
      where: { status: (status as never) ?? { notIn: ['DECIDED', 'CLOSED'] } },
      include: { booking: { select: { reference: true } } },
      orderBy: { createdAt: 'asc' },
      take: 200,
    });
  }

  async assign(auth: AuthContext, id: string, meta: RequestMeta) {
    const { dispute } = await this.access(auth, id, true);
    if (CLOSED.includes(dispute.status)) throw ApiError.conflict(ErrorCode.DISPUTE_INVALID, 'Litige clos');
    await this.prisma.dispute.update({
      where: { id },
      data: {
        assignedAgentId: auth.userId,
        status: dispute.status === 'OPEN' ? 'IN_REVIEW' : dispute.status,
      },
    });
    await this.audit.adminAction(
      { actorUserId: auth.userId, action: 'dispute.assign', resourceType: 'dispute', resourceId: id },
      meta,
    );
    return this.view(auth, id);
  }

  async requestInfo(auth: AuthContext, id: string, question: string, meta: RequestMeta) {
    const { dispute } = await this.access(auth, id, true);
    if (CLOSED.includes(dispute.status)) throw ApiError.conflict(ErrorCode.DISPUTE_INVALID, 'Litige clos');
    await this.prisma.$transaction(async (tx) => {
      await tx.dispute.update({
        where: { id },
        data: { status: 'AWAITING_INFO', assignedAgentId: dispute.assignedAgentId ?? auth.userId },
      });
      await tx.disputeMessage.create({ data: { disputeId: id, authorUserId: auth.userId, body: question } });
      await emitEvent(tx, {
        aggregateType: 'booking',
        aggregateId: dispute.bookingId,
        type: 'dispute.info_requested',
        payload: { disputeId: id },
      });
    });
    await this.audit.adminAction(
      {
        actorUserId: auth.userId,
        action: 'dispute.request_info',
        resourceType: 'dispute',
        resourceId: id,
        justification: question,
      },
      meta,
    );
    return this.view(auth, id);
  }

  async decide(
    auth: AuthContext,
    id: string,
    dto: {
      outcome: DisputeOutcome;
      decisionText: string;
      refundAmount?: number;
      depositRetainAmount?: number;
    },
    meta: RequestMeta,
  ) {
    const { dispute } = await this.access(auth, id, true);
    if (CLOSED.includes(dispute.status))
      throw ApiError.conflict(ErrorCode.DISPUTE_INVALID, 'Litige déjà tranché');
    const booking = await this.prisma.booking.findUniqueOrThrow({ where: { id: dispute.bookingId } });
    if (booking.renterUserId === auth.userId || booking.ownerUserId === auth.userId)
      throw ApiError.forbidden(
        ErrorCode.CANNOT_MODIFY_SELF,
        'Conflit d’intérêts : vous êtes partie au litige',
      );
    const payment = dto.refundAmount
      ? await this.prisma.paymentTransaction.findFirst({
          where: { bookingId: booking.id, purpose: 'BOOKING', method: 'PLATFORM', status: 'SUCCEEDED' },
        })
      : null;
    if (dto.refundAmount && !payment)
      throw ApiError.unprocessable(ErrorCode.DISPUTE_INVALID, 'Aucun paiement plateforme à rembourser');
    await this.prisma.$transaction(async (tx) => {
      const done = await tx.dispute.updateMany({
        where: { id, status: { notIn: ['DECIDED', 'CLOSED'] } },
        data: {
          status: 'DECIDED',
          outcome: dto.outcome,
          decisionText: dto.decisionText,
          decidedAt: new Date(),
          assignedAgentId: dispute.assignedAgentId ?? auth.userId,
        },
      });
      if (done.count !== 1) throw ApiError.conflict(ErrorCode.CONFLICT, 'Litige modifié entre-temps');
      if (booking.status === 'DISPUTED')
        await this.bookings.moveIn(
          tx,
          booking,
          'resolve',
          'admin',
          auth.userId,
          'COMPLETED',
          {},
          dto.outcome,
        );
      await emitEvent(tx, {
        aggregateType: 'booking',
        aggregateId: booking.id,
        type: 'dispute.decided',
        payload: { disputeId: id, outcome: dto.outcome },
      });
      await this.audit.adminAction(
        {
          actorUserId: auth.userId,
          action: 'dispute.decide',
          resourceType: 'dispute',
          resourceId: id,
          justification: dto.decisionText,
          after: {
            outcome: dto.outcome,
            refund: dto.refundAmount ?? 0,
            depositRetain: dto.depositRetainAmount ?? null,
          },
        },
        meta,
        tx,
      );
    });
    if (payment && dto.refundAmount)
      await this.payments.refund(
        payment.id,
        BigInt(dto.refundAmount),
        `Décision de litige ${id}`,
        auth.userId,
        `dispute:${id}`,
      );
    if (dto.depositRetainAmount !== undefined) {
      const fresh = await this.prisma.booking.findUniqueOrThrow({ where: { id: booking.id } });
      await this.payments.applyDeposit(
        fresh,
        BigInt(dto.depositRetainAmount),
        `Décision de litige : ${dto.decisionText.slice(0, 200)}`,
        auth.userId,
        meta,
        false,
      );
    }
    return this.view(auth, id);
  }

  /** Parties à la réservation, ou agents habilités (disputes.decide) ; les autres : 404. */
  private async access(auth: AuthContext, id: string, agentOnly = false) {
    const dispute = await this.prisma.dispute.findUnique({ where: { id }, include: { booking: true } });
    if (!dispute) throw ApiError.notFound('Litige introuvable');
    const agent =
      this.rbac.check(await this.rbac.access(auth.userId), Permission.DISPUTES_DECIDE, auth.mfa) ===
      'granted';
    if (agentOnly && !agent) throw ApiError.forbidden(ErrorCode.FORBIDDEN, 'Réservé aux agents');
    if (!agent) await this.bookings.loadParty(auth, dispute.bookingId); // 404 pour un tiers
    return { dispute, agent };
  }
}
