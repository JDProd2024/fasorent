import { createHash, randomUUID } from 'node:crypto';
import { Inject, Injectable, Logger } from '@nestjs/common';
import { Booking, LedgerAccount, PaymentPurpose, PaymentTransaction, Prisma } from '@prisma/client';
import { ErrorCode, SYSTEM_USER_ID } from '@fasorent/types';
import { ApiError } from '../common/api-error';
import { IdempotencyService } from '../common/idempotency.service';
import { RequestMeta } from '../common/request-context';
import { AuditService } from '../audit/audit.service';
import { emitEvent } from '../audit/outbox';
import { AuthContext } from '../auth/decorators';
import { BookingsService, json } from '../bookings/bookings.service';
import { MediaService } from '../media/media.service';
import { PrismaService } from '../prisma/prisma.service';
import { LedgerService } from './ledger.service';
import { PAYMENT_PROVIDER, PaymentProviderAdapter } from './provider';

type Tx = Prisma.TransactionClient;

/**
 * Paiements (§6.1–§6.3, EX-26 à EX-30, EX-33). Un paiement n'est confirmé que par le serveur, après
 * vérification auprès du prestataire (webhook authentifié ou interrogation) ; jamais sur la foi du
 * navigateur. Chaque confirmation est idempotente : un webhook rejoué ne crée ni double
 * confirmation ni double écriture.
 */
@Injectable()
export class PaymentsService {
  private readonly logger = new Logger(PaymentsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly bookings: BookingsService,
    private readonly ledger: LedgerService,
    private readonly media: MediaService,
    private readonly idem: IdempotencyService,
    private readonly audit: AuditService,
    @Inject(PAYMENT_PROVIDER) private readonly provider: PaymentProviderAdapter,
  ) {
    bookings.onConfirm(async (tx, b) => {
      if (b.paymentMethod === 'PLATFORM' && b.depositAmount > 0n && this.provider.supportsEscrow)
        await tx.deposit.updateMany({
          where: { bookingId: b.id, status: 'DECLARED' },
          data: { mechanism: 'PROVIDER_ESCROW' },
        });
    });
    bookings.onCancelled((bookingId) => this.refundCancellation(bookingId));
  }

  private readonly invoiceHooks: ((tx: Tx, t: PaymentTransaction) => Promise<void>)[] = [];

  /** Facture payée (abonnement, sponsoring) : effet métier dans la transaction de confirmation. */
  onInvoicePaid(hook: (tx: Tx, t: PaymentTransaction) => Promise<void>): void {
    this.invoiceHooks.push(hook);
  }

  /** Paiement d'une facture émise par la plateforme, par le prestataire (mêmes garanties que la location). */
  async initiateInvoice(auth: AuthContext, invoiceId: string, idemKey: string | undefined) {
    return this.idem.run(idemKey, auth.userId, `POST /invoices/${invoiceId}/pay`, {}, async () => {
      const inv = await this.prisma.invoice.findUnique({ where: { id: invoiceId } });
      if (!inv) throw ApiError.notFound('Facture introuvable');
      if (inv.status !== 'ISSUED')
        throw ApiError.conflict(ErrorCode.PAYMENT_NOT_ALLOWED, `Facture à l’état ${inv.status}`);
      const purpose =
        inv.kind === 'SPONSORING' ? 'SPONSORING' : inv.kind === 'SUBSCRIPTION' ? 'SUBSCRIPTION' : null;
      if (!purpose)
        throw ApiError.unprocessable(ErrorCode.PAYMENT_NOT_ALLOWED, 'Facture non payable en ligne');
      const open = await this.prisma.paymentTransaction.findFirst({
        where: { invoiceId, status: { in: ['INITIATED', 'PENDING'] } },
      });
      if (open) return this.view(open);
      const providerRow = await this.providerRow();
      const t = await this.prisma.paymentTransaction.create({
        data: {
          purpose,
          method: 'PLATFORM',
          amount: inv.amount + inv.taxAmount,
          currency: inv.currency,
          invoiceId,
          payerUserId: auth.userId,
          providerId: providerRow.id,
          idempotencyKey: `pay:${randomUUID()}`,
        },
      });
      const payer = await this.prisma.user.findUniqueOrThrow({ where: { id: auth.userId } });
      const res = await this.call(t.id, 'initialize', { amount: Number(t.amount), reference: t.id }, () =>
        this.provider.initialize({
          amount: t.amount,
          currency: t.currency,
          reference: t.id,
          payerPhone: payer.phone,
          description: `FasoRent facture ${inv.number}`,
        }),
      );
      const updated = await this.prisma.paymentTransaction.update({
        where: { id: t.id },
        data: { providerReference: res.providerReference, status: 'PENDING' },
      });
      return { ...this.view(updated), instructions: res.instructions };
    });
  }

  // ───────────────────────────── Initialisation ─────────────────────────────

  async initiate(
    auth: AuthContext,
    bookingId: string,
    purpose: 'BOOKING' | 'EXTENSION' | 'DEPOSIT',
    extensionId: string | undefined,
    idemKey: string | undefined,
  ) {
    return this.idem.run(
      idemKey,
      auth.userId,
      `POST /bookings/${bookingId}/payments`,
      { purpose, extensionId },
      async () => {
        const { booking } = await this.bookings.asRole(auth, bookingId, 'renter');
        if (booking.paymentMethod !== 'PLATFORM')
          throw ApiError.unprocessable(
            ErrorCode.PAYMENT_NOT_ALLOWED,
            'Paiement direct : déclarez le paiement avec sa preuve',
          );
        let amount: bigint;
        if (purpose === 'BOOKING') {
          if (
            booking.status !== 'AWAITING_PAYMENT' ||
            !booking.paymentDeadline ||
            booking.paymentDeadline < new Date()
          )
            throw ApiError.conflict(
              ErrorCode.PAYMENT_NOT_ALLOWED,
              'Réservation non payable (statut ou délai)',
            );
          amount = booking.totalAmount;
        } else if (purpose === 'EXTENSION') {
          const ext = await this.prisma.bookingExtension.findFirst({
            where: { id: extensionId, bookingId, status: 'ACCEPTED' },
          });
          if (!ext)
            throw ApiError.conflict(ErrorCode.PAYMENT_NOT_ALLOWED, 'Prolongation acceptée introuvable');
          amount = ext.extraAmount;
        } else {
          const dep = await this.prisma.deposit.findUnique({ where: { bookingId } });
          if (
            !dep ||
            dep.mechanism !== 'PROVIDER_ESCROW' ||
            dep.status !== 'DECLARED' ||
            !['CONFIRMED', 'ACTIVE'].includes(booking.status)
          )
            throw ApiError.conflict(
              ErrorCode.PAYMENT_NOT_ALLOWED,
              'Aucune caution à verser par la plateforme',
            );
          amount = dep.amount;
        }
        const open = await this.prisma.paymentTransaction.findFirst({
          where: {
            bookingId,
            purpose,
            extensionId: extensionId ?? null,
            status: { in: ['INITIATED', 'PENDING', 'SUCCEEDED'] },
          },
        });
        if (open?.status === 'SUCCEEDED') throw ApiError.conflict(ErrorCode.PAYMENT_NOT_ALLOWED, 'Déjà payé');
        if (open) return this.view(open);

        const providerRow = await this.providerRow();
        const t = await this.prisma.paymentTransaction.create({
          data: {
            purpose,
            method: 'PLATFORM',
            amount,
            currency: booking.currency,
            bookingId,
            extensionId: purpose === 'EXTENSION' ? extensionId : null,
            payerUserId: auth.userId,
            providerId: providerRow.id,
            idempotencyKey: `pay:${randomUUID()}`,
          },
        });
        const payer = await this.prisma.user.findUniqueOrThrow({ where: { id: auth.userId } });
        const res = await this.call(t.id, 'initialize', { amount: Number(amount), reference: t.id }, () =>
          this.provider.initialize({
            amount,
            currency: booking.currency,
            reference: t.id,
            payerPhone: payer.phone,
            description: `FasoRent ${booking.reference}`,
          }),
        );
        const updated = await this.prisma.paymentTransaction.update({
          where: { id: t.id },
          data: { providerReference: res.providerReference, status: 'PENDING' },
        });
        return { ...this.view(updated), instructions: res.instructions };
      },
    );
  }

  // ───────────────────────────── Confirmation ─────────────────────────────

  async handleWebhook(
    providerKey: string,
    headers: Record<string, string | string[] | undefined>,
    rawBody: Buffer | undefined,
  ) {
    const providerRow = await this.prisma.paymentProvider.findUnique({ where: { key: providerKey } });
    if (!providerRow || providerKey !== this.provider.key) throw ApiError.notFound('Prestataire inconnu');
    const body = rawBody ?? Buffer.alloc(0);
    const event = this.provider.parseWebhook(headers, body);
    let payload: Prisma.InputJsonValue;
    try {
      payload = JSON.parse(body.toString('utf8') || '{}') as Prisma.InputJsonValue;
    } catch {
      payload = { raw: body.toString('base64') };
    }
    if (!event) {
      await this.prisma.paymentWebhook.create({
        data: {
          providerId: providerRow.id,
          eventId: `invalid:${randomUUID()}`,
          signatureValid: false,
          payload,
        },
      });
      throw ApiError.unauthorized(ErrorCode.WEBHOOK_SIGNATURE_INVALID, 'Signature de webhook invalide');
    }
    let hook;
    try {
      hook = await this.prisma.paymentWebhook.create({
        data: { providerId: providerRow.id, eventId: event.eventId, signatureValid: true, payload },
      });
    } catch (e) {
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002')
        return { received: true, duplicate: true };
      throw e;
    }
    const t = await this.prisma.paymentTransaction.findFirst({
      where: { providerId: providerRow.id, providerReference: event.providerReference },
    });
    try {
      if (t && event.kind === 'payment') await this.sync(t);
      await this.prisma.paymentWebhook.update({
        where: { id: hook.id },
        data: { processedAt: new Date(), transactionId: t?.id },
      });
    } catch (e) {
      await this.prisma.paymentWebhook.update({
        where: { id: hook.id },
        data: { processingError: (e as Error).message.slice(0, 500), transactionId: t?.id },
      });
      throw e;
    }
    return { received: true, duplicate: false };
  }

  /** Interrogation du prestataire par le client qui attend sa confirmation. */
  async verify(auth: AuthContext, id: string) {
    const t = await this.ownTransaction(auth, id);
    if (t.method === 'PLATFORM' && ['INITIATED', 'PENDING'].includes(t.status)) await this.sync(t);
    return this.view(await this.prisma.paymentTransaction.findUniqueOrThrow({ where: { id } }));
  }

  async get(auth: AuthContext, id: string) {
    return this.view(await this.ownTransaction(auth, id));
  }

  private async sync(t: PaymentTransaction): Promise<void> {
    if (!t.providerReference) return;
    const v = await this.call(t.id, 'verify', { providerReference: t.providerReference }, () =>
      this.provider.verify(t.providerReference!),
    );
    if (v.status === 'SUCCEEDED') {
      if (v.amount !== t.amount || v.currency !== t.currency) {
        await this.prisma.paymentTransaction.updateMany({
          where: { id: t.id, status: { in: ['INITIATED', 'PENDING'] } },
          data: { status: 'FAILED', failureCode: 'AMOUNT_MISMATCH' },
        });
        this.logger.error(`Montant prestataire ${v.amount} ≠ attendu ${t.amount} pour ${t.id}`);
        return;
      }
      await this.applySuccess(t.id);
    } else if (v.status !== 'PENDING') {
      await this.prisma.paymentTransaction.updateMany({
        where: { id: t.id, status: { in: ['INITIATED', 'PENDING'] } },
        data: { status: v.status === 'FAILED' ? 'FAILED' : v.status === 'EXPIRED' ? 'EXPIRED' : 'CANCELLED' },
      });
    }
  }

  private async applySuccess(transactionId: string): Promise<void> {
    let lateRefund: { id: string; amount: bigint } | null = null;
    await this.prisma.$transaction(async (tx) => {
      const done = await tx.paymentTransaction.updateMany({
        where: { id: transactionId, status: { in: ['INITIATED', 'PENDING'] } },
        data: { status: 'SUCCEEDED', verifiedAt: new Date() },
      });
      if (done.count !== 1) return; // déjà traité : aucune double écriture
      const t = await tx.paymentTransaction.findUniqueOrThrow({ where: { id: transactionId } });
      const clearing = await this.ledger.clearing(tx, this.provider.key, t.currency);
      const journal = `payment:${t.id}`;
      if (t.invoiceId) {
        const revenue = await this.ledger.account(
          tx,
          t.purpose === 'SPONSORING' ? 'platform:sponsoring' : 'platform:subscriptions',
          t.purpose === 'SPONSORING' ? 'Sponsoring' : 'Abonnements professionnels',
          'REVENUE',
          t.currency,
        );
        await this.ledger.post(tx, journal, [
          {
            debit: clearing,
            credit: revenue,
            amount: t.amount,
            origin: 'PAYMENT',
            transactionId: t.id,
            description: `Facture ${t.invoiceId}`,
          },
        ]);
        await tx.invoice.update({ where: { id: t.invoiceId }, data: { status: 'PAID', paidAt: new Date() } });
        for (const hook of this.invoiceHooks) await hook(tx, t);
        await emitEvent(tx, {
          aggregateType: 'invoice',
          aggregateId: t.invoiceId,
          type: 'invoice.paid',
          payload: { purpose: t.purpose, amount: Number(t.amount) },
        });
        return;
      }
      const booking = await tx.booking.findUniqueOrThrow({ where: { id: t.bookingId! } });
      if (t.purpose === 'DEPOSIT') {
        await this.ledger.post(tx, journal, [
          {
            debit: clearing,
            credit: await this.ledger.depositsHeld(tx, t.currency),
            amount: t.amount,
            origin: 'DEPOSIT',
            bookingId: booking.id,
            transactionId: t.id,
            description: 'Caution encaissée',
          },
        ]);
        await tx.deposit.update({
          where: { bookingId: booking.id },
          data: { status: 'HELD', transactionId: t.id },
        });
      } else {
        const split = await this.split(tx, booking, t);
        const owner = await this.ledger.ownerPayable(
          tx,
          { userId: booking.ownerUserId, organizationId: booking.organizationId },
          t.currency,
        );
        await this.ledger.post(tx, journal, [
          {
            debit: clearing,
            credit: owner,
            amount: split.ownerNet,
            origin: 'PAYMENT',
            bookingId: booking.id,
            transactionId: t.id,
            description: 'Location due au propriétaire',
          },
          {
            debit: clearing,
            credit: await this.ledger.commission(tx, t.currency),
            amount: split.commission,
            origin: 'COMMISSION',
            bookingId: booking.id,
            transactionId: t.id,
            description: 'Commission propriétaire',
          },
          {
            debit: clearing,
            credit: await this.ledger.serviceFee(tx, t.currency),
            amount: split.serviceFee,
            origin: 'COMMISSION',
            bookingId: booking.id,
            transactionId: t.id,
            description: 'Frais de service locataire',
          },
        ]);
        if (t.purpose === 'BOOKING') {
          for (const c of split.commissions)
            await tx.commission.upsert({
              where: { bookingId_payer: { bookingId: booking.id, payer: c.payer } },
              update: {},
              create: { ...c, bookingId: booking.id, currency: t.currency },
            });
          if (booking.status === 'AWAITING_PAYMENT') await this.bookings.markPaid(tx, booking.id);
          else lateRefund = { id: t.id, amount: t.amount }; // paiement arrivé après expiration ou annulation
        } else if (t.extensionId) {
          await tx.bookingExtension.update({ where: { id: t.extensionId }, data: { status: 'PAID' } });
        }
      }
      await emitEvent(tx, {
        aggregateType: 'payment',
        aggregateId: t.id,
        type: 'payment.succeeded',
        payload: { bookingId: booking.id, purpose: t.purpose, amount: Number(t.amount) },
      });
    });
    if (lateRefund) {
      const r = lateRefund as { id: string; amount: bigint };
      await this.refund(
        r.id,
        r.amount,
        'Paiement reçu après expiration ou annulation de la réservation',
        SYSTEM_USER_ID,
        `late:${r.id}`,
      );
    }
  }

  /** Répartition d'un encaissement : net propriétaire, commission, frais de service (§6.4). */
  private async split(tx: Tx, booking: Booking, t: PaymentTransaction) {
    const b = booking.priceBreakdown as {
      ownerCommission?: string;
      serviceFee?: string;
      subtotal?: string;
      commissionRules?: { renter: string | null; owner: string | null };
    };
    if (t.purpose === 'BOOKING') {
      const serviceFee = BigInt(b.serviceFee ?? '0');
      const commission = BigInt(b.ownerCommission ?? '0');
      const subtotal = BigInt(b.subtotal ?? '0');
      const commissions: { payer: 'OWNER' | 'RENTER'; ruleId: string; baseAmount: bigint; amount: bigint }[] =
        [];
      if (b.commissionRules?.owner)
        commissions.push({
          payer: 'OWNER',
          ruleId: b.commissionRules.owner,
          baseAmount: subtotal,
          amount: commission,
        });
      if (b.commissionRules?.renter)
        commissions.push({
          payer: 'RENTER',
          ruleId: b.commissionRules.renter,
          baseAmount: subtotal,
          amount: serviceFee,
        });
      return { serviceFee, commission, ownerNet: t.amount - serviceFee - commission, commissions };
    }
    // Prolongation : mêmes proportions que la réservation initiale.
    const subtotal = BigInt(b.subtotal ?? '0');
    const fee0 = BigInt(b.serviceFee ?? '0');
    const com0 = BigInt(b.ownerCommission ?? '0');
    const rental = subtotal + fee0 > 0n ? (t.amount * subtotal) / (subtotal + fee0) : t.amount;
    const serviceFee = t.amount - rental;
    const commission = subtotal > 0n ? (rental * com0) / subtotal : 0n;
    void tx;
    return { serviceFee, commission, ownerNet: rental - commission, commissions: [] };
  }

  // ───────────────────────────── Remboursements ─────────────────────────────

  /**
   * Remboursement complet ou partiel (EX-30). Le total remboursé ne dépasse jamais le payé.
   * Les frais de service ne sont remboursés qu'au-delà de la part location et livraison
   * (ou si serviceFeePart est fixé). Écritures inverses réparties au prorata de l'encaissement.
   */
  async refund(
    transactionId: string,
    amount: bigint,
    reason: string,
    requestedById: string,
    idempotencyKey: string,
    serviceFeePart?: bigint,
  ) {
    const existing = await this.prisma.refund.findUnique({ where: { idempotencyKey } });
    if (existing) return json(existing);
    if (amount <= 0n)
      throw ApiError.unprocessable(ErrorCode.VALIDATION_FAILED, 'Montant de remboursement invalide');
    const refund = await this.prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT id FROM payment_transactions WHERE id = ${transactionId}::uuid FOR UPDATE`;
      const t = await tx.paymentTransaction.findUniqueOrThrow({ where: { id: transactionId } });
      if (t.status !== 'SUCCEEDED' || t.method !== 'PLATFORM')
        throw ApiError.conflict(
          ErrorCode.PAYMENT_NOT_ALLOWED,
          'Seul un paiement plateforme réussi se rembourse',
        );
      const prior = await tx.refund.aggregate({
        where: { transactionId, status: { notIn: ['FAILED', 'REJECTED'] } },
        _sum: { amount: true },
      });
      const already = prior._sum.amount ?? 0n;
      if (already + amount > t.amount)
        throw ApiError.unprocessable(
          ErrorCode.REFUND_EXCEEDS_PAID,
          'Le remboursement dépasse le montant payé',
          {
            paid: Number(t.amount),
            alreadyRefunded: Number(already),
            requested: Number(amount),
          },
        );
      return tx.refund.create({
        data: {
          transactionId,
          bookingId: t.bookingId,
          amount,
          currency: t.currency,
          status: 'PROCESSING',
          reason,
          idempotencyKey,
          requestedById,
          approvedById: requestedById,
        },
      });
    });
    const t = await this.prisma.paymentTransaction.findUniqueOrThrow({ where: { id: transactionId } });
    let res;
    try {
      res = await this.call(t.id, 'refund', { amount: Number(amount) }, () =>
        this.provider.refund(t.providerReference!, amount, refund.id),
      );
    } catch (e) {
      await this.prisma.refund.update({ where: { id: refund.id }, data: { status: 'FAILED' } });
      throw ApiError.conflict(
        ErrorCode.PAYMENT_PROVIDER_ERROR,
        `Remboursement refusé par le prestataire : ${(e as Error).message}`,
      );
    }
    await this.prisma.$transaction(async (tx) => {
      await tx.refund.update({
        where: { id: refund.id },
        data: { status: 'SUCCEEDED', providerReference: res.reference, completedAt: new Date() },
      });
      await this.postRefund(tx, t, refund.id, amount, serviceFeePart);
      await emitEvent(tx, {
        aggregateType: 'payment',
        aggregateId: t.id,
        type: 'refund.succeeded',
        payload: { refundId: refund.id, amount: Number(amount), bookingId: t.bookingId },
      });
    });
    return json(await this.prisma.refund.findUniqueOrThrow({ where: { id: refund.id } }));
  }

  private async postRefund(
    tx: Tx,
    t: PaymentTransaction,
    refundId: string,
    amount: bigint,
    serviceFeePart?: bigint,
  ) {
    const clearing = await this.ledger.clearing(tx, this.provider.key, t.currency);
    // Encaissement d'origine, par compte crédité, moins ce qui a déjà été remboursé.
    const orig = await tx.ledgerEntry.findMany({
      where: { transactionId: t.id, refundId: null, debitAccountId: clearing.id },
      include: { creditAccount: true },
    });
    const prior = await tx.ledgerEntry.findMany({
      where: {
        transactionId: t.id,
        refundId: { not: null, notIn: [refundId] },
        creditAccountId: clearing.id,
      },
    });
    const remaining = new Map<string, { account: LedgerAccount; amount: bigint }>();
    for (const e of orig) {
      const r = remaining.get(e.creditAccountId) ?? { account: e.creditAccount, amount: 0n };
      r.amount += e.amount;
      remaining.set(e.creditAccountId, r);
    }
    for (const e of prior) {
      const r = remaining.get(e.debitAccountId);
      if (r) r.amount -= e.amount;
    }
    const isFee = (a: LedgerAccount) => a.code.startsWith('platform:service_fee');
    const feeRemaining = [...remaining.values()]
      .filter((r) => isFee(r.account))
      .reduce((s, r) => s + r.amount, 0n);
    const otherRemaining = [...remaining.values()]
      .filter((r) => !isFee(r.account))
      .reduce((s, r) => s + r.amount, 0n);
    let fee = serviceFeePart ?? (amount > otherRemaining ? amount - otherRemaining : 0n);
    if (fee > feeRemaining) fee = feeRemaining;
    if (fee > amount) fee = amount;
    let rest = amount - fee;
    const others = [...remaining.values()].filter((r) => !isFee(r.account) && r.amount > 0n);
    const postings = [];
    for (const [i, r] of others.entries()) {
      const part =
        i === others.length - 1
          ? rest
          : otherRemaining > 0n
            ? ((amount - fee) * r.amount) / otherRemaining
            : 0n;
      const take = part > r.amount ? r.amount : part;
      rest -= take;
      postings.push({
        debit: r.account,
        credit: clearing,
        amount: take,
        origin: 'REFUND' as const,
        bookingId: t.bookingId,
        transactionId: t.id,
        refundId,
        description: 'Remboursement',
      });
    }
    const feeAcc = [...remaining.values()].find((r) => isFee(r.account));
    if (fee > 0n && feeAcc)
      postings.push({
        debit: feeAcc.account,
        credit: clearing,
        amount: fee,
        origin: 'REFUND' as const,
        bookingId: t.bookingId,
        transactionId: t.id,
        refundId,
        description: 'Remboursement des frais de service',
      });
    await this.ledger.post(tx, `refund:${refundId}`, postings);
  }

  /** Annulation d'une réservation payée : remboursement automatique du montant prévu par la politique. */
  private async refundCancellation(bookingId: string): Promise<void> {
    const c = await this.prisma.cancellation.findUnique({ where: { bookingId } });
    const t = await this.prisma.paymentTransaction.findFirst({
      where: { bookingId, purpose: 'BOOKING', method: 'PLATFORM', status: 'SUCCEEDED' },
    });
    if (!c || !t || c.refundAmount <= 0n) return;
    await this.refund(
      t.id,
      c.refundAmount,
      `Annulation (${c.reason})`,
      c.actorUserId ?? SYSTEM_USER_ID,
      `cancel:${bookingId}`,
    );
  }

  // ───────────────────────────── Paiement direct (§6.1) ─────────────────────────────

  async declareDirect(auth: AuthContext, bookingId: string, proofMediaId: string, meta: RequestMeta) {
    const { booking } = await this.bookings.asRole(auth, bookingId, 'renter');
    if (
      booking.paymentMethod !== 'DIRECT' ||
      !['CONFIRMED', 'ACTIVE', 'OVERDUE', 'COMPLETED'].includes(booking.status)
    )
      throw ApiError.conflict(
        ErrorCode.PAYMENT_NOT_ALLOWED,
        'Réservation confirmée en paiement direct requise',
      );
    await this.media.assertUsable(auth.userId, [proofMediaId], ['EVIDENCE']);
    if (
      await this.prisma.paymentTransaction.count({
        where: { bookingId, method: 'DIRECT', purpose: 'BOOKING', status: { in: ['PENDING', 'SUCCEEDED'] } },
      })
    )
      throw ApiError.conflict(ErrorCode.CONFLICT, 'Paiement direct déjà déclaré');
    const t = await this.prisma.paymentTransaction.create({
      data: {
        purpose: 'BOOKING',
        method: 'DIRECT',
        status: 'PENDING',
        amount: booking.totalAmount,
        currency: booking.currency,
        bookingId,
        payerUserId: auth.userId,
        proofMediaId,
        idempotencyKey: `direct:${bookingId}:${randomUUID()}`,
      },
    });
    await this.audit.log(
      {
        event: 'payment.direct.declared',
        actorUserId: auth.userId,
        resourceType: 'payment',
        resourceId: t.id,
      },
      meta,
    );
    return this.view(t);
  }

  /** Le propriétaire confirme avoir reçu le paiement ; la commission lui sera facturée (A-16). */
  async confirmDirect(auth: AuthContext, id: string, meta: RequestMeta) {
    const t = await this.prisma.paymentTransaction.findUnique({ where: { id } });
    if (!t || t.method !== 'DIRECT' || !t.bookingId) throw ApiError.notFound('Paiement introuvable');
    const { booking } = await this.bookings.asRole(auth, t.bookingId, 'owner');
    await this.prisma.$transaction(async (tx) => {
      const done = await tx.paymentTransaction.updateMany({
        where: { id, status: 'PENDING' },
        data: { status: 'SUCCEEDED', confirmedById: auth.userId, verifiedAt: new Date() },
      });
      if (done.count !== 1) throw ApiError.conflict(ErrorCode.INVALID_TRANSITION, 'Paiement déjà traité');
      const b = booking.priceBreakdown as {
        ownerCommission?: string;
        subtotal?: string;
        commissionRules?: { owner: string | null };
      };
      const commission = BigInt(b.ownerCommission ?? '0');
      const o = { userId: booking.ownerUserId, organizationId: booking.organizationId };
      await this.ledger.post(tx, `direct:${id}`, [
        {
          debit: await this.ledger.ownerReceivable(tx, o, t.currency),
          credit: await this.ledger.commission(tx, t.currency),
          amount: commission,
          origin: 'COMMISSION',
          bookingId: booking.id,
          transactionId: id,
          description: 'Commission sur paiement direct, facturée au propriétaire (A-16)',
        },
      ]);
      if (b.commissionRules?.owner)
        await tx.commission.upsert({
          where: { bookingId_payer: { bookingId: booking.id, payer: 'OWNER' } },
          update: {},
          create: {
            bookingId: booking.id,
            payer: 'OWNER',
            ruleId: b.commissionRules.owner,
            baseAmount: BigInt(b.subtotal ?? '0'),
            amount: commission,
            currency: t.currency,
          },
        });
      await emitEvent(tx, {
        aggregateType: 'payment',
        aggregateId: id,
        type: 'payment.direct.confirmed',
        payload: { bookingId: booking.id },
      });
    });
    await this.audit.log(
      {
        event: 'payment.direct.confirmed',
        actorUserId: auth.userId,
        resourceType: 'payment',
        resourceId: id,
      },
      meta,
    );
    return this.view(await this.prisma.paymentTransaction.findUniqueOrThrow({ where: { id } }));
  }

  // ───────────────────────────── Caution (§6.6, A-14) ─────────────────────────────

  async settleDeposit(
    auth: AuthContext,
    bookingId: string,
    retain: bigint,
    reason: string | undefined,
    meta: RequestMeta,
  ) {
    const { booking } = await this.bookings.asRole(auth, bookingId, 'owner');
    return this.applyDeposit(booking, retain, reason, auth.userId, meta, true);
  }

  /**
   * Règlement de la caution. Par le propriétaire : retenue seulement sur dommages constatés ou retard.
   * Par une décision de litige (requireGround=false) : la décision motivée tient lieu de justification.
   */
  async applyDeposit(
    booking: Booking,
    retain: bigint,
    reason: string | undefined,
    actorUserId: string,
    meta: RequestMeta,
    requireGround: boolean,
  ) {
    const bookingId = booking.id;
    const dep = await this.prisma.deposit.findUnique({ where: { bookingId } });
    if (!dep) throw ApiError.notFound('Aucune caution');
    if (booking.status !== 'COMPLETED')
      throw ApiError.conflict(ErrorCode.DEPOSIT_INVALID, 'La caution se règle après la restitution');
    const expected = dep.mechanism === 'PROVIDER_ESCROW' ? 'HELD' : 'DECLARED';
    if (dep.status !== expected)
      throw ApiError.conflict(ErrorCode.DEPOSIT_INVALID, `Caution à l’état ${dep.status}`);
    if (retain < 0n || retain > dep.amount)
      throw ApiError.unprocessable(ErrorCode.DEPOSIT_INVALID, 'Retenue hors limites');
    if (retain > 0n) {
      const ret = await this.prisma.handover.findUnique({
        where: { bookingId_kind: { bookingId, kind: 'RETURN' } },
      });
      if (
        !reason ||
        reason.length < 10 ||
        (requireGround && !ret?.damagesDeclared && booking.latePenaltyAmount === 0n)
      )
        throw ApiError.unprocessable(
          ErrorCode.DEPOSIT_INVALID,
          'Retenue possible seulement avec dommages constatés ou retard, et un motif',
        );
    }
    const status = retain === 0n ? 'RELEASED' : retain === dep.amount ? 'RETAINED' : 'PARTIALLY_RETAINED';
    await this.prisma.$transaction(async (tx) => {
      const done = await tx.deposit.updateMany({
        where: { id: dep.id, status: expected },
        data: {
          status,
          retainedAmount: retain,
          decisionReason: reason,
          decidedById: actorUserId,
          settledAt: new Date(),
        },
      });
      if (done.count !== 1) throw ApiError.conflict(ErrorCode.CONFLICT, 'Caution modifiée entre-temps');
      if (dep.mechanism === 'PROVIDER_ESCROW' && retain > 0n)
        await this.ledger.post(tx, `deposit:${dep.id}:retain`, [
          {
            debit: await this.ledger.depositsHeld(tx, dep.currency),
            credit: await this.ledger.ownerPayable(
              tx,
              { userId: booking.ownerUserId, organizationId: booking.organizationId },
              dep.currency,
            ),
            amount: retain,
            origin: 'DEPOSIT',
            bookingId,
            transactionId: dep.transactionId,
            description: 'Retenue sur caution, au profit du propriétaire',
          },
        ]);
      await emitEvent(tx, {
        aggregateType: 'booking',
        aggregateId: bookingId,
        type: 'deposit.settled',
        payload: { status, retained: Number(retain) },
      });
    });
    if (dep.mechanism === 'PROVIDER_ESCROW' && dep.transactionId && dep.amount - retain > 0n)
      await this.refund(
        dep.transactionId,
        dep.amount - retain,
        'Restitution de caution',
        actorUserId,
        `deposit:${dep.id}`,
      );
    await this.audit.log(
      {
        event: 'deposit.settled',
        actorUserId,
        resourceType: 'booking',
        resourceId: bookingId,
        metadata: { retained: Number(retain) },
      },
      meta,
    );
    return json(await this.prisma.deposit.findUniqueOrThrow({ where: { bookingId } }));
  }

  // ───────────────────────────── Outils ─────────────────────────────

  async providerRow() {
    const p = await this.prisma.paymentProvider.findUnique({ where: { key: this.provider.key } });
    if (!p || !p.isActive)
      throw ApiError.conflict(ErrorCode.PAYMENT_PROVIDER_ERROR, 'Prestataire de paiement non configuré');
    return p;
  }

  /** Journalise chaque appel au prestataire (payment_attempts), sans donnée sensible. */
  private async call<T>(
    transactionId: string,
    operation: string,
    request: object,
    fn: () => Promise<T>,
  ): Promise<T> {
    const start = Date.now();
    try {
      const res = await fn();
      await this.prisma.paymentAttempt.create({
        data: {
          transactionId,
          operation,
          requestPayload: request,
          responsePayload: JSON.parse(
            JSON.stringify(res, (_k, v: unknown) => (typeof v === 'bigint' ? Number(v) : v)),
          ) as object,
          durationMs: Date.now() - start,
        },
      });
      return res;
    } catch (e) {
      await this.prisma.paymentAttempt.create({
        data: {
          transactionId,
          operation,
          requestPayload: request,
          errorCode: (e as Error).message.slice(0, 200),
          durationMs: Date.now() - start,
        },
      });
      throw e;
    }
  }

  private async ownTransaction(auth: AuthContext, id: string): Promise<PaymentTransaction> {
    const t = await this.prisma.paymentTransaction.findUnique({ where: { id } });
    if (t?.bookingId) {
      await this.bookings.loadParty(auth, t.bookingId);
      return t;
    }
    if (t && t.payerUserId === auth.userId) return t;
    throw ApiError.notFound('Paiement introuvable');
  }

  view(t: PaymentTransaction) {
    return json({
      id: t.id,
      purpose: t.purpose as PaymentPurpose,
      method: t.method,
      status: t.status,
      amount: t.amount,
      currency: t.currency,
      bookingId: t.bookingId,
      extensionId: t.extensionId,
      providerReference: t.providerReference,
      verifiedAt: t.verifiedAt,
      failureCode: t.failureCode,
      createdAt: t.createdAt,
    });
  }

  /** Empreinte stable d'un numéro de compte de versement (jamais stocké en clair). */
  static token(number: string): string {
    return createHash('sha256').update(number.replace(/\s/g, '')).digest('hex');
  }
}
