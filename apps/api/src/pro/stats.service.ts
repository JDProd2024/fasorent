import { Injectable } from '@nestjs/common';
import { OrgCapability } from '@fasorent/types';
import { AuthContext } from '../auth/decorators';
import { renderPdf } from '../contracts/pdf';
import { LedgerService } from '../finance/ledger.service';
import { OrganizationsService } from '../organizations/organizations.service';
import { PrismaService } from '../prisma/prisma.service';

interface Period {
  from: Date;
  to: Date;
}

/**
 * Statistiques (§9.2, REC-021). Tout indicateur financier vient du grand livre, seule source de
 * vérité ; les tableaux métier (commissions, remboursements) servent de contrôle croisé.
 */
@Injectable()
export class StatsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly ledger: LedgerService,
    private readonly orgs: OrganizationsService,
  ) {}

  /** Mouvement net (crédit − débit) des comptes dont le code commence par prefix, sur la période. */
  private async net(prefix: string, p: Period, currency = 'XOF'): Promise<number> {
    const [r] = await this.prisma.$queryRaw<{ n: bigint | null }[]>`
      SELECT (COALESCE(SUM(CASE WHEN c.code LIKE ${prefix + '%'} THEN e.amount END), 0)
            - COALESCE(SUM(CASE WHEN d.code LIKE ${prefix + '%'} THEN e.amount END), 0))::bigint AS n
      FROM ledger_entries e
      JOIN ledger_accounts c ON c.id = e."creditAccountId"
      JOIN ledger_accounts d ON d.id = e."debitAccountId"
      WHERE e.currency = ${currency} AND e."occurredAt" >= ${p.from} AND e."occurredAt" < ${p.to}`;
    return Number(r?.n ?? 0n);
  }

  async platform(p: Period) {
    const [commission, serviceFee, subscriptions, sponsoring] = await Promise.all([
      this.net('platform:commission', p),
      this.net('platform:service_fee', p),
      this.net('platform:subscriptions', p),
      this.net('platform:sponsoring', p),
    ]);
    // Encaissements et remboursements chez le prestataire (hors cautions, qui ne sont pas du chiffre d'affaires).
    const [flows] = await this.prisma.$queryRaw<
      { cashin: bigint | null; refunds: bigint | null; deposits: bigint | null }[]
    >`
      SELECT
        SUM(CASE WHEN d.code LIKE 'provider:%' AND e.origin IN ('PAYMENT','COMMISSION') THEN e.amount END)::bigint AS cashin,
        SUM(CASE WHEN c.code LIKE 'provider:%' AND e.origin = 'REFUND' THEN e.amount END)::bigint AS refunds,
        SUM(CASE WHEN d.code LIKE 'provider:%' AND e.origin = 'DEPOSIT' THEN e.amount END)::bigint AS deposits
      FROM ledger_entries e
      JOIN ledger_accounts c ON c.id = e."creditAccountId"
      JOIN ledger_accounts d ON d.id = e."debitAccountId"
      WHERE e."occurredAt" >= ${p.from} AND e."occurredAt" < ${p.to}`;
    const bookings = await this.prisma.booking.groupBy({
      by: ['status'],
      where: { createdAt: { gte: p.from, lt: p.to } },
      _count: true,
    });
    const [users, listings, disputes, reports] = await Promise.all([
      this.prisma.user.count({ where: { createdAt: { gte: p.from, lt: p.to } } }),
      this.prisma.listing.count({ where: { publishedAt: { gte: p.from, lt: p.to } } }),
      this.prisma.dispute.count({ where: { status: { notIn: ['DECIDED', 'CLOSED'] } } }),
      this.prisma.report.count({ where: { status: { in: ['OPEN', 'IN_REVIEW'] } } }),
    ]);
    // Contrôles : balance équilibrée ; commissions enregistrées = commissions comptabilisées.
    const tb = await this.ledger.trialBalance();
    const recorded = await this.prisma.commission.aggregate({
      where: { createdAt: { gte: p.from, lt: p.to } },
      _sum: { amount: true },
    });
    const ledgerCommissions = await this.grossCommissions(p);
    return {
      period: { from: p.from, to: p.to },
      currency: 'XOF',
      revenue: {
        commission,
        serviceFee,
        subscriptions,
        sponsoring,
        total: commission + serviceFee + subscriptions + sponsoring,
      },
      flows: {
        cashIn: Number(flows?.cashin ?? 0n),
        refunds: Number(flows?.refunds ?? 0n),
        depositsHeld: Number(flows?.deposits ?? 0n),
      },
      bookings: Object.fromEntries(bookings.map((b) => [b.status, b._count])),
      activity: {
        newUsers: users,
        publishedListings: listings,
        openDisputes: disputes,
        openReports: reports,
      },
      checks: {
        ledgerBalanced: tb.totals.every((t) => t.balanced),
        commissionsRecorded: Number(recorded._sum.amount ?? 0n),
        commissionsInLedger: ledgerCommissions,
        commissionsReconciled: Number(recorded._sum.amount ?? 0n) === ledgerCommissions,
      },
    };
  }

  /**
   * Commissions et frais comptabilisés à l'encaissement d'une réservation (avant remboursements),
   * à comparer aux lignes de la table commissions (les prolongations n'en créent pas).
   */
  private async grossCommissions(p: Period): Promise<number> {
    const [r] = await this.prisma.$queryRaw<{ n: bigint | null }[]>`
      SELECT SUM(e.amount)::bigint AS n FROM ledger_entries e
      JOIN ledger_accounts c ON c.id = e."creditAccountId"
      JOIN payment_transactions t ON t.id = e."transactionId"
      WHERE e.origin = 'COMMISSION' AND t.purpose = 'BOOKING'
        AND (c.code LIKE 'platform:commission%' OR c.code LIKE 'platform:service_fee%')
        AND e."occurredAt" >= ${p.from} AND e."occurredAt" < ${p.to}`;
    return Number(r?.n ?? 0n);
  }

  async organization(auth: AuthContext, orgId: string, p: Period) {
    await this.orgs.assertCapability(auth, orgId, OrgCapability.VIEW_FINANCES);
    const org = await this.prisma.organization.findUniqueOrThrow({ where: { id: orgId } });
    const [earned] = await this.prisma.$queryRaw<{ n: bigint | null }[]>`
      SELECT (COALESCE(SUM(CASE WHEN c."organizationId" = ${orgId}::uuid AND c.code LIKE 'owner:%:payable%' THEN e.amount END), 0)
            - COALESCE(SUM(CASE WHEN d."organizationId" = ${orgId}::uuid AND d.code LIKE 'owner:%:payable%' AND e.origin <> 'PAYOUT' THEN e.amount END), 0))::bigint AS n
      FROM ledger_entries e
      JOIN ledger_accounts c ON c.id = e."creditAccountId"
      JOIN ledger_accounts d ON d.id = e."debitAccountId"
      WHERE e."occurredAt" >= ${p.from} AND e."occurredAt" < ${p.to}`;
    const bookings = await this.prisma.booking.groupBy({
      by: ['status'],
      where: { organizationId: orgId, createdAt: { gte: p.from, lt: p.to } },
      _count: true,
    });
    const listings = await this.prisma.listing.groupBy({
      by: ['status'],
      where: { organizationId: orgId, deletedAt: null },
      _count: true,
    });
    const paidOut = await this.prisma.payout.aggregate({
      where: { payoutAccount: { organizationId: orgId }, status: 'PAID', paidAt: { gte: p.from, lt: p.to } },
      _sum: { amount: true },
    });
    return {
      organization: { id: org.id, name: org.name },
      period: { from: p.from, to: p.to },
      currency: 'XOF',
      netEarnings: Number(earned?.n ?? 0n),
      paidOut: Number(paidOut._sum.amount ?? 0n),
      bookings: Object.fromEntries(bookings.map((b) => [b.status, b._count])),
      listings: Object.fromEntries(listings.map((l) => [l.status, l._count])),
    };
  }

  /** Rapport d'activité PDF (§9.1). */
  async organizationPdf(auth: AuthContext, orgId: string, p: Period): Promise<Buffer> {
    const s = await this.organization(auth, orgId, p);
    const fmt = (o: Record<string, number>) =>
      Object.entries(o)
        .map(([k, v]) => `  ${k} : ${v}`)
        .join('\n') || '  aucune';
    return renderPdf(
      [
        `FASORENT - RAPPORT D'ACTIVITÉ`,
        s.organization.name,
        `Période : ${p.from.toISOString().slice(0, 10)} au ${p.to.toISOString().slice(0, 10)}`,
        '',
        `Revenus nets (grand livre) : ${s.netEarnings} XOF`,
        `Versements effectués : ${s.paidOut} XOF`,
        '',
        'Réservations par statut :',
        fmt(s.bookings),
        '',
        'Annonces par statut :',
        fmt(s.listings),
      ].join('\n'),
    );
  }
}
