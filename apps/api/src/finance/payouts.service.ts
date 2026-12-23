import { randomUUID } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { ErrorCode, OrgCapability } from '@fasorent/types';
import { ApiError } from '../common/api-error';
import { IdempotencyService } from '../common/idempotency.service';
import { RequestMeta } from '../common/request-context';
import { AuditService } from '../audit/audit.service';
import { emitEvent } from '../audit/outbox';
import { AuthContext } from '../auth/decorators';
import { json } from '../bookings/bookings.service';
import { OrganizationsService } from '../organizations/organizations.service';
import { PrismaService } from '../prisma/prisma.service';
import { LedgerService } from './ledger.service';
import { PaymentsService } from './payments.service';
import { PAYMENT_PROVIDER, PaymentProviderAdapter } from './provider';

/**
 * Soldes, versements (§6.6, EX-34) et rapprochement avec le prestataire. Le solde disponible est
 * celui du grand livre, moins les versements en cours et les sommes des locations non terminées.
 */
@Injectable()
export class PayoutsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly ledger: LedgerService,
    private readonly payments: PaymentsService,
    private readonly orgs: OrganizationsService,
    private readonly idem: IdempotencyService,
    private readonly audit: AuditService,
    @Inject(PAYMENT_PROVIDER) private readonly provider: PaymentProviderAdapter,
  ) {}

  private async holder(auth: AuthContext, organizationId?: string) {
    if (organizationId) {
      await this.orgs.assertCapability(auth, organizationId, OrgCapability.VIEW_FINANCES);
      return { userId: auth.userId, organizationId };
    }
    return { userId: auth.userId, organizationId: null };
  }

  async balance(auth: AuthContext, organizationId?: string, currency = 'XOF') {
    const o = await this.holder(auth, organizationId);
    const acc = await this.prisma.$transaction((tx) => this.ledger.ownerPayable(tx, o, currency));
    const balance = await this.ledger.balance(acc.id);
    const [held] = await this.prisma.$queryRaw<{ n: bigint | null }[]>`
      SELECT sum(CASE WHEN e."creditAccountId" = ${acc.id}::uuid THEN e.amount ELSE -e.amount END)::bigint AS n
      FROM ledger_entries e JOIN bookings b ON b.id = e."bookingId"
      WHERE (e."creditAccountId" = ${acc.id}::uuid OR e."debitAccountId" = ${acc.id}::uuid)
        AND e."payoutId" IS NULL AND b.status::text NOT IN ('COMPLETED')`;
    const pending = await this.prisma.payout.aggregate({
      where: {
        payoutAccount: o.organizationId ? { organizationId: o.organizationId } : { userId: o.userId },
        status: { in: ['REQUESTED', 'APPROVED', 'PROCESSING'] },
      },
      _sum: { amount: true },
    });
    const heldAmount = held?.n && held.n > 0n ? held.n : 0n;
    const pendingAmount = pending._sum.amount ?? 0n;
    const available = balance - heldAmount - pendingAmount;
    const receivable = await this.prisma.$transaction((tx) => this.ledger.ownerReceivable(tx, o, currency));
    return json({
      currency,
      balance,
      heldForOngoingRentals: heldAmount,
      pendingPayouts: pendingAmount,
      available: available > 0n ? available : 0n,
      commissionDue: await this.ledger.balance(receivable.id),
    });
  }

  async accounts(auth: AuthContext, organizationId?: string) {
    const o = await this.holder(auth, organizationId);
    return json(
      await this.prisma.payoutAccount.findMany({
        where: {
          deletedAt: null,
          ...(o.organizationId
            ? { organizationId: o.organizationId }
            : { userId: o.userId, organizationId: null }),
        },
        select: {
          id: true,
          kind: true,
          providerKey: true,
          holderName: true,
          maskedNumber: true,
          isDefault: true,
          verifiedAt: true,
          createdAt: true,
        },
      }),
    );
  }

  async addAccount(
    auth: AuthContext,
    dto: {
      kind: 'MOBILE_MONEY' | 'BANK';
      providerKey: string;
      holderName: string;
      number: string;
      organizationId?: string;
    },
    meta: RequestMeta,
  ) {
    if (dto.organizationId)
      await this.orgs.assertCapability(auth, dto.organizationId, OrgCapability.MANAGE_SETTINGS);
    const digits = dto.number.replace(/\s/g, '');
    const where = dto.organizationId ? { organizationId: dto.organizationId } : { userId: auth.userId };
    const first = (await this.prisma.payoutAccount.count({ where: { ...where, deletedAt: null } })) === 0;
    const a = await this.prisma.payoutAccount.create({
      data: {
        ...(dto.organizationId ? { organizationId: dto.organizationId } : { userId: auth.userId }),
        kind: dto.kind,
        providerKey: dto.providerKey,
        holderName: dto.holderName,
        maskedNumber: `${'•'.repeat(Math.max(0, digits.length - 4))}${digits.slice(-4)}`,
        providerTokenRef: PaymentsService.token(digits), // le numéro complet n'est jamais conservé
        isDefault: first,
      },
    });
    await this.audit.log(
      {
        event: 'payout_account.created',
        actorUserId: auth.userId,
        resourceType: 'payout_account',
        resourceId: a.id,
      },
      meta,
    );
    return json({
      id: a.id,
      kind: a.kind,
      providerKey: a.providerKey,
      holderName: a.holderName,
      maskedNumber: a.maskedNumber,
      isDefault: a.isDefault,
    });
  }

  async request(
    auth: AuthContext,
    dto: { amount: number; payoutAccountId: string; organizationId?: string },
    idemKey: string | undefined,
    meta: RequestMeta,
  ) {
    return this.idem.run(idemKey, auth.userId, 'POST /payouts', dto, async () => {
      if (dto.organizationId)
        await this.orgs.assertCapability(auth, dto.organizationId, OrgCapability.MANAGE_SETTINGS);
      const acc = await this.prisma.payoutAccount.findFirst({
        where: {
          id: dto.payoutAccountId,
          deletedAt: null,
          ...(dto.organizationId
            ? { organizationId: dto.organizationId }
            : { userId: auth.userId, organizationId: null }),
        },
      });
      if (!acc) throw ApiError.notFound('Compte de versement introuvable');
      const amount = BigInt(dto.amount);
      // Sérialise les demandes d'un même titulaire pour que deux demandes simultanées ne dépassent pas le solde.
      return this.prisma.$transaction(
        async (tx) => {
          await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${'payout:' + (dto.organizationId ?? auth.userId)}))`;
          const b = await this.balance(auth, dto.organizationId);
          if (amount <= 0n || amount > BigInt(b.available))
            throw ApiError.unprocessable(ErrorCode.PAYOUT_INVALID, 'Montant supérieur au solde disponible', {
              available: b.available,
            });
          const p = await tx.payout.create({
            data: {
              payoutAccountId: acc.id,
              amount,
              currency: 'XOF',
              idempotencyKey: `payout:${randomUUID()}`,
              requestedById: auth.userId,
            },
          });
          await this.audit.log(
            {
              event: 'payout.requested',
              actorUserId: auth.userId,
              resourceType: 'payout',
              resourceId: p.id,
              metadata: { amount: dto.amount },
            },
            meta,
            tx,
          );
          return json(p);
        },
        { isolationLevel: Prisma.TransactionIsolationLevel.ReadCommitted },
      );
    });
  }

  async list(auth: AuthContext, organizationId?: string) {
    const o = await this.holder(auth, organizationId);
    return json(
      await this.prisma.payout.findMany({
        where: {
          payoutAccount: o.organizationId
            ? { organizationId: o.organizationId }
            : { userId: o.userId, organizationId: null },
        },
        orderBy: { requestedAt: 'desc' },
        take: 100,
      }),
    );
  }

  /** Validation par la finance (payouts.approve, MFA) puis exécution par le prestataire. */
  async approve(auth: AuthContext, id: string, justification: string, meta: RequestMeta) {
    const p = await this.prisma.payout.findUnique({ where: { id }, include: { payoutAccount: true } });
    if (!p) throw ApiError.notFound('Versement introuvable');
    if (p.requestedById === auth.userId)
      throw ApiError.forbidden(ErrorCode.FORBIDDEN, 'On ne valide pas son propre versement');
    const done = await this.prisma.payout.updateMany({
      where: { id, status: 'REQUESTED' },
      data: { status: 'PROCESSING', approvedById: auth.userId },
    });
    if (done.count !== 1)
      throw ApiError.conflict(ErrorCode.INVALID_TRANSITION, `Versement à l’état ${p.status}`);
    await this.audit.adminAction(
      {
        actorUserId: auth.userId,
        action: 'payout.approve',
        resourceType: 'payout',
        resourceId: id,
        justification,
      },
      meta,
    );
    let res;
    try {
      res = await this.provider.payout(
        { providerKey: p.payoutAccount.providerKey, tokenRef: p.payoutAccount.providerTokenRef },
        p.amount,
        p.currency,
        p.idempotencyKey,
      );
    } catch (e) {
      await this.prisma.payout.update({
        where: { id },
        data: { status: 'FAILED', failureCode: (e as Error).message.slice(0, 100) },
      });
      throw ApiError.conflict(ErrorCode.PAYMENT_PROVIDER_ERROR, 'Versement refusé par le prestataire');
    }
    await this.prisma.$transaction(async (tx) => {
      await tx.payout.update({
        where: { id },
        data: { status: 'PAID', paidAt: new Date(), providerReference: res.reference },
      });
      const owner = {
        userId: p.payoutAccount.userId ?? p.requestedById,
        organizationId: p.payoutAccount.organizationId,
      };
      await this.ledger.post(tx, `payout:${id}`, [
        {
          debit: await this.ledger.ownerPayable(tx, owner, p.currency),
          credit: await this.ledger.clearing(tx, this.provider.key, p.currency),
          amount: p.amount,
          origin: 'PAYOUT',
          payoutId: id,
          description: 'Versement au propriétaire',
        },
      ]);
      await emitEvent(tx, {
        aggregateType: 'payout',
        aggregateId: id,
        type: 'payout.paid',
        payload: { amount: Number(p.amount) },
      });
    });
    return json(await this.prisma.payout.findUniqueOrThrow({ where: { id } }));
  }

  async reject(auth: AuthContext, id: string, justification: string, meta: RequestMeta) {
    const done = await this.prisma.payout.updateMany({
      where: { id, status: 'REQUESTED' },
      data: { status: 'CANCELLED', approvedById: auth.userId, failureCode: 'REJECTED' },
    });
    if (done.count !== 1) throw ApiError.conflict(ErrorCode.INVALID_TRANSITION, 'Versement non annulable');
    await this.audit.adminAction(
      {
        actorUserId: auth.userId,
        action: 'payout.reject',
        resourceType: 'payout',
        resourceId: id,
        justification,
      },
      meta,
    );
    return json(await this.prisma.payout.findUniqueOrThrow({ where: { id } }));
  }

  // ───────────────────────────── Rapprochement ─────────────────────────────

  /**
   * Compare le relevé du prestataire aux paiements confirmés de la période : chaque écart est
   * enregistré (montant différent, absent chez nous, absent chez le prestataire) pour traitement.
   */
  async reconcile(auth: AuthContext, from: Date, to: Date, meta: RequestMeta) {
    const providerRow = await this.payments.providerRow();
    const lines = await this.provider.statement(from, to);
    const internal = await this.prisma.paymentTransaction.findMany({
      where: { providerId: providerRow.id, status: 'SUCCEEDED', verifiedAt: { gte: from, lt: to } },
    });
    const byRef = new Map(internal.map((t) => [t.providerReference, t]));
    const records: Prisma.ReconciliationRecordCreateManyInput[] = [];
    const seen = new Set<string>();
    for (const l of lines) {
      const t =
        byRef.get(l.providerReference) ??
        (await this.prisma.paymentTransaction.findFirst({
          where: { providerId: providerRow.id, providerReference: l.providerReference },
        }));
      seen.add(l.providerReference);
      const status =
        !t || t.status !== 'SUCCEEDED'
          ? 'MISSING_INTERNAL'
          : t.amount !== l.amount
            ? 'AMOUNT_MISMATCH'
            : 'MATCHED';
      records.push({
        providerId: providerRow.id,
        periodStart: from,
        periodEnd: to,
        providerReference: l.providerReference,
        transactionId: t?.id,
        providerAmount: l.amount,
        internalAmount: t?.amount,
        currency: l.currency,
        status,
      });
    }
    for (const t of internal)
      if (t.providerReference && !seen.has(t.providerReference))
        records.push({
          providerId: providerRow.id,
          periodStart: from,
          periodEnd: to,
          providerReference: t.providerReference,
          transactionId: t.id,
          internalAmount: t.amount,
          currency: t.currency,
          status: 'MISSING_PROVIDER',
        });
    await this.prisma.reconciliationRecord.createMany({ data: records });
    await this.audit.adminAction(
      {
        actorUserId: auth.userId,
        action: 'reconciliation.run',
        resourceType: 'provider',
        resourceId: providerRow.id,
        after: { from: from.toISOString(), to: to.toISOString(), lines: records.length },
      },
      meta,
    );
    const count = (s: string) => records.filter((r) => r.status === s).length;
    return {
      matched: count('MATCHED'),
      amountMismatch: count('AMOUNT_MISMATCH'),
      missingInternal: count('MISSING_INTERNAL'),
      missingProvider: count('MISSING_PROVIDER'),
    };
  }

  async discrepancies() {
    return json(
      await this.prisma.reconciliationRecord.findMany({
        where: { status: { notIn: ['MATCHED', 'RESOLVED'] } },
        orderBy: { createdAt: 'desc' },
        take: 200,
      }),
    );
  }

  async resolve(auth: AuthContext, id: string, notes: string, meta: RequestMeta) {
    const done = await this.prisma.reconciliationRecord.updateMany({
      where: { id, status: { notIn: ['MATCHED', 'RESOLVED'] } },
      data: { status: 'RESOLVED', notes, resolvedById: auth.userId },
    });
    if (done.count !== 1) throw ApiError.notFound('Écart introuvable');
    await this.audit.adminAction(
      {
        actorUserId: auth.userId,
        action: 'reconciliation.resolve',
        resourceType: 'reconciliation',
        resourceId: id,
        justification: notes,
      },
      meta,
    );
    return json(await this.prisma.reconciliationRecord.findUniqueOrThrow({ where: { id } }));
  }
}
