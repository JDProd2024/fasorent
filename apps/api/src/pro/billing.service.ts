import { Injectable } from '@nestjs/common';
import { InvoiceKind, PaymentTransaction, Prisma } from '@prisma/client';
import { ErrorCode, OrgCapability, SYSTEM_USER_ID } from '@fasorent/types';
import { ApiError } from '../common/api-error';
import { RequestMeta } from '../common/request-context';
import { AuditService } from '../audit/audit.service';
import { AuthContext } from '../auth/decorators';
import { json } from '../bookings/bookings.service';
import { renderPdf } from '../contracts/pdf';
import { PaymentsService } from '../finance/payments.service';
import { ListingsService } from '../listings/listings.service';
import { MediaService } from '../media/media.service';
import { OrganizationsService } from '../organizations/organizations.service';
import { PrismaService } from '../prisma/prisma.service';
import { orgListingQuota } from './limits';

type Tx = Prisma.TransactionClient;

/** Tarif du sponsoring par jour et par emplacement (réglable plus tard par catégorie). */
export const SPONSORING_DAILY = { search_top: 1_000n, home: 2_000n, category: 750n } as const;
export type Placement = keyof typeof SPONSORING_DAILY;

const PERIOD_MONTHS = { MONTH: 1, QUARTER: 3, YEAR: 12 } as const;

function addMonths(d: Date, n: number): Date {
  const r = new Date(d);
  r.setUTCMonth(r.getUTCMonth() + n);
  return r;
}

/**
 * Abonnements prépayés (A-20), factures numérotées sans trou et sponsoring signalé (§4.1, §9.1).
 * Une facture est émise avant le paiement ; son paiement passe par le prestataire avec les mêmes
 * garanties que la location (confirmation serveur, idempotence, grand livre).
 */
@Injectable()
export class BillingService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly payments: PaymentsService,
    private readonly listings: ListingsService,
    private readonly orgs: OrganizationsService,
    private readonly media: MediaService,
    private readonly audit: AuditService,
  ) {
    payments.onInvoicePaid((tx, t) => this.onPaid(tx, t));
  }

  plans(countryCode = 'BF') {
    return this.prisma.subscriptionPlan
      .findMany({ where: { countryCode, isActive: true }, orderBy: { priceAmount: 'asc' } })
      .then((rows) => json(rows));
  }

  // ───────────────────────────── Abonnements ─────────────────────────────

  async subscribe(auth: AuthContext, orgId: string, planKey: string, meta: RequestMeta) {
    await this.orgs.assertCapability(auth, orgId, OrgCapability.MANAGE_SETTINGS);
    const org = await this.prisma.organization.findUniqueOrThrow({ where: { id: orgId } });
    const plan = await this.prisma.subscriptionPlan.findFirst({
      where: { key: planKey, isActive: true, countryCode: org.countryCode },
    });
    if (!plan) throw ApiError.notFound('Offre introuvable');
    const unpaid = await this.prisma.invoice.findFirst({
      where: { organizationId: orgId, kind: 'SUBSCRIPTION', status: 'ISSUED' },
    });
    if (unpaid)
      throw ApiError.conflict(ErrorCode.CONFLICT, 'Une facture d’abonnement attend déjà son paiement', {
        invoiceId: unpaid.id,
      });
    const invoice = await this.prisma.$transaction(async (tx) => {
      const current = await tx.subscription.findFirst({
        where: { organizationId: orgId, status: 'ACTIVE' },
        orderBy: { currentPeriodEnd: 'desc' },
      });
      // Renouvellement : la nouvelle période commence à la fin de la période payée.
      const start = current && current.currentPeriodEnd > new Date() ? current.currentPeriodEnd : new Date();
      const end = addMonths(start, PERIOD_MONTHS[plan.period]);
      const label = `Abonnement ${plan.name} du ${start.toISOString().slice(0, 10)} au ${end.toISOString().slice(0, 10)}`;
      return this.issue(tx, {
        kind: 'SUBSCRIPTION',
        organizationId: orgId,
        currency: plan.currency,
        lines: [
          {
            label,
            quantity: 1,
            unitAmount: plan.priceAmount,
            planId: plan.id,
            periodStart: start.toISOString(),
            periodEnd: end.toISOString(),
          },
        ],
        issuedBy: auth.userId,
      });
    });
    await this.audit.log(
      {
        event: 'subscription.invoiced',
        actorUserId: auth.userId,
        resourceType: 'organization',
        resourceId: orgId,
        metadata: { invoiceId: invoice.id, plan: plan.key },
      },
      meta,
    );
    return this.invoiceView(invoice.id);
  }

  async subscriptions(auth: AuthContext, orgId: string) {
    await this.orgs.assertCapability(auth, orgId, OrgCapability.VIEW);
    const rows = await this.prisma.subscription.findMany({
      where: { organizationId: orgId },
      include: { plan: true },
      orderBy: { currentPeriodStart: 'desc' },
    });
    const active = rows.find(
      (r) => r.status === 'ACTIVE' && r.currentPeriodStart <= new Date() && r.currentPeriodEnd > new Date(),
    );
    return json({ active: active ?? null, limits: await this.limits(orgId), history: rows });
  }

  /** Limites applicables : celles de l'offre active, sinon l'offre gratuite. */
  limits(orgId: string) {
    return orgListingQuota(this.prisma, orgId);
  }

  /** Fin de la période prépayée : l'abonnement expire, l'organisation revient à l'offre gratuite. */
  async expireDue(now = new Date(Date.now())): Promise<number> {
    const r = await this.prisma.subscription.updateMany({
      where: { status: 'ACTIVE', currentPeriodEnd: { lte: now } },
      data: { status: 'EXPIRED' },
    });
    return r.count;
  }

  // ───────────────────────────── Sponsoring ─────────────────────────────

  async sponsor(auth: AuthContext, listingId: string, placement: Placement, days: number, meta: RequestMeta) {
    const l = await this.listings.manageable(auth, listingId);
    if (l.status !== 'PUBLISHED')
      throw ApiError.conflict(ErrorCode.LISTING_UNAVAILABLE, 'Seule une annonce publiée se sponsorise');
    const start = new Date();
    const end = new Date(start.getTime() + days * 86_400_000);
    const invoice = await this.prisma.$transaction((tx) =>
      this.issue(tx, {
        kind: 'SPONSORING',
        organizationId: l.organizationId,
        userId: l.organizationId ? null : l.ownerUserId,
        currency: l.currency,
        lines: [
          {
            label: `Mise en avant « ${l.title} » (${placement}), ${days} jour(s)`,
            quantity: days,
            unitAmount: SPONSORING_DAILY[placement],
            listingId,
            placement,
            startsAt: start.toISOString(),
            endsAt: end.toISOString(),
          },
        ],
        issuedBy: auth.userId,
      }),
    );
    await this.audit.log(
      {
        event: 'sponsoring.invoiced',
        actorUserId: auth.userId,
        resourceType: 'listing',
        resourceId: listingId,
        metadata: { invoiceId: invoice.id },
      },
      meta,
    );
    return this.invoiceView(invoice.id);
  }

  /** Mise en avant offerte ou corrigée par l'administration (journalisée). */
  async adminSponsor(
    auth: AuthContext,
    listingId: string,
    placement: Placement,
    days: number,
    justification: string,
    meta: RequestMeta,
  ) {
    const l = await this.prisma.listing.findFirst({
      where: { id: listingId, status: 'PUBLISHED', deletedAt: null },
    });
    if (!l) throw ApiError.notFound('Annonce publiée introuvable');
    const s = await this.prisma.sponsoredListing.create({
      data: { listingId, placement, startsAt: new Date(), endsAt: new Date(Date.now() + days * 86_400_000) },
    });
    await this.audit.adminAction(
      {
        actorUserId: auth.userId,
        action: 'sponsoring.create',
        resourceType: 'listing',
        resourceId: listingId,
        justification,
        after: { placement, days },
      },
      meta,
    );
    return s;
  }

  async stopSponsoring(auth: AuthContext, id: string, justification: string, meta: RequestMeta) {
    const s = await this.prisma.sponsoredListing.update({ where: { id }, data: { isActive: false } });
    await this.audit.adminAction(
      {
        actorUserId: auth.userId,
        action: 'sponsoring.stop',
        resourceType: 'sponsored_listing',
        resourceId: id,
        justification,
      },
      meta,
    );
    return s;
  }

  // ───────────────────────────── Factures ─────────────────────────────

  async myInvoices(auth: AuthContext, orgId?: string) {
    if (orgId) await this.orgs.assertCapability(auth, orgId, OrgCapability.VIEW_FINANCES);
    const rows = await this.prisma.invoice.findMany({
      where: orgId ? { organizationId: orgId } : { userId: auth.userId, organizationId: null },
      orderBy: { createdAt: 'desc' },
      take: 200,
    });
    return json(rows.map(({ lines: _l, ...r }) => r));
  }

  async invoice(auth: AuthContext, id: string) {
    const inv = await this.prisma.invoice.findUnique({ where: { id } });
    if (!inv) throw ApiError.notFound('Facture introuvable');
    if (inv.organizationId)
      await this.orgs.assertCapability(auth, inv.organizationId, OrgCapability.VIEW_FINANCES);
    else if (inv.userId !== auth.userId) throw ApiError.notFound('Facture introuvable');
    return this.invoiceView(id);
  }

  async pay(auth: AuthContext, id: string, idemKey: string | undefined) {
    await this.invoice(auth, id);
    return this.payments.initiateInvoice(auth, id, idemKey);
  }

  private async invoiceView(id: string) {
    const inv = await this.prisma.invoice.findUniqueOrThrow({ where: { id }, include: { pdf: true } });
    const { pdf, ...rest } = inv;
    return json({ ...rest, pdfUrl: pdf ? await this.media.signedUrl(pdf) : null });
  }

  /**
   * Émission : numéro pris dans la séquence de l'année sous verrou de ligne, dans la transaction de
   * création. Un échec annule aussi l'incrément : la numérotation reste continue.
   */
  async issue(
    tx: Tx,
    p: {
      kind: InvoiceKind;
      organizationId?: string | null;
      userId?: string | null;
      currency: string;
      lines: ({ label: string; quantity: number; unitAmount: bigint } & Record<string, unknown>)[];
      issuedBy: string;
    },
  ) {
    const now = new Date();
    const year = now.getUTCFullYear();
    const [seq] = await tx.$queryRaw<{ last: number }[]>`
      INSERT INTO invoice_sequences (series, year, last) VALUES ('FR', ${year}, 1)
      ON CONFLICT (series, year) DO UPDATE SET last = invoice_sequences.last + 1
      RETURNING last`;
    const number = `FR-${year}-${String(seq!.last).padStart(6, '0')}`;
    const lines = p.lines.map((l) => ({
      ...l,
      unitAmount: Number(l.unitAmount),
      amount: Number(l.unitAmount) * l.quantity,
    }));
    const amount = BigInt(lines.reduce((s, l) => s + l.amount, 0));
    const pdfText = [
      'FASORENT - FACTURE',
      `Numéro : ${number}`,
      `Date : ${now.toISOString().slice(0, 10)}`,
      '',
      ...lines.map((l) => `${l.label} : ${l.quantity} x ${l.unitAmount} = ${l.amount} ${p.currency}`),
      '',
      `Total HT : ${amount} ${p.currency}`,
      'TVA : 0 (régime à confirmer, A-18)',
      `Total TTC : ${amount} ${p.currency}`,
    ].join('\n');
    const pdf = await this.media.storeGenerated(
      p.issuedBy ?? SYSTEM_USER_ID,
      renderPdf(pdfText),
      'application/pdf',
      tx,
    );
    return tx.invoice.create({
      data: {
        number,
        kind: p.kind,
        status: 'ISSUED',
        organizationId: p.organizationId ?? null,
        userId: p.userId ?? (p.organizationId ? null : p.issuedBy),
        amount,
        taxAmount: 0n,
        currency: p.currency,
        lines: lines as unknown as Prisma.InputJsonValue,
        pdfMediaId: pdf.id,
        issuedAt: now,
        dueAt: new Date(now.getTime() + 7 * 86_400_000),
      },
    });
  }

  /** Facture payée : abonnement activé ou prolongé, ou mise en avant ouverte. */
  private async onPaid(tx: Tx, t: PaymentTransaction): Promise<void> {
    const inv = await tx.invoice.findUniqueOrThrow({ where: { id: t.invoiceId! } });
    const line = (inv.lines as Record<string, unknown>[])[0]!;
    if (inv.kind === 'SUBSCRIPTION') {
      const start = new Date(String(line.periodStart));
      const end = new Date(String(line.periodEnd));
      const current = await tx.subscription.findFirst({
        where: { organizationId: inv.organizationId!, status: 'ACTIVE' },
        orderBy: { currentPeriodEnd: 'desc' },
      });
      if (
        current &&
        current.planId === line.planId &&
        current.currentPeriodEnd.getTime() === start.getTime()
      ) {
        await tx.subscription.update({ where: { id: current.id }, data: { currentPeriodEnd: end } });
        await tx.invoice.update({ where: { id: inv.id }, data: { subscriptionId: current.id } });
      } else {
        if (current)
          await tx.subscription.update({ where: { id: current.id }, data: { cancelAtPeriodEnd: true } });
        const s = await tx.subscription.create({
          data: {
            organizationId: inv.organizationId!,
            planId: String(line.planId),
            currentPeriodStart: start,
            currentPeriodEnd: end,
          },
        });
        await tx.invoice.update({ where: { id: inv.id }, data: { subscriptionId: s.id } });
      }
    } else if (inv.kind === 'SPONSORING') {
      const days = Number(line.quantity);
      const start = new Date();
      await tx.sponsoredListing.create({
        data: {
          listingId: String(line.listingId),
          placement: String(line.placement),
          startsAt: start,
          endsAt: new Date(start.getTime() + days * 86_400_000),
          invoiceId: inv.id,
        },
      });
    }
  }
}
