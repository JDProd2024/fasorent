import { Injectable } from '@nestjs/common';
import { LedgerAccount, LedgerAccountType, LedgerOrigin, Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';

type Tx = Prisma.TransactionClient;

export interface Posting {
  debit: LedgerAccount;
  credit: LedgerAccount;
  amount: bigint;
  origin: LedgerOrigin;
  bookingId?: string | null;
  transactionId?: string | null;
  refundId?: string | null;
  payoutId?: string | null;
  description?: string;
}

/**
 * Grand livre en partie double (§6.5, REC-011). Chaque écriture débite un compte et en crédite un
 * autre du même montant : l'équilibre est garanti par construction. La base refuse toute
 * modification ou suppression ; une correction passe par une contre-écriture exacte.
 *
 * Comptes (A-13 : les fonds sont détenus par le prestataire agréé, FasoRent n'en tient que la trace) :
 * - provider:<clé>:clearing     actif   fonds encaissés chez le prestataire
 * - owner:<id>:payable          passif  dû au propriétaire, versé par le prestataire
 * - owner:<id>:receivable       actif   commission due par le propriétaire (paiement direct, A-16)
 * - platform:commission         produit commission propriétaire
 * - platform:service_fee        produit frais de service locataire
 * - deposits:held               passif  cautions détenues, jamais en produit (§4.4)
 */
@Injectable()
export class LedgerService {
  constructor(private readonly prisma: PrismaService) {}

  async account(
    tx: Tx,
    code: string,
    name: string,
    type: LedgerAccountType,
    currency: string,
    owner: { userId?: string | null; organizationId?: string | null } = {},
  ): Promise<LedgerAccount> {
    const key = `${code}:${currency}`;
    return tx.ledgerAccount.upsert({
      where: { code: key },
      update: {},
      create: {
        code: key,
        name,
        type,
        currency,
        ownerUserId: owner.userId ?? null,
        organizationId: owner.organizationId ?? null,
      },
    });
  }

  clearing(tx: Tx, providerKey: string, currency: string) {
    return this.account(
      tx,
      `provider:${providerKey}:clearing`,
      `Fonds chez le prestataire ${providerKey}`,
      'ASSET',
      currency,
    );
  }

  ownerPayable(tx: Tx, o: { userId: string; organizationId: string | null }, currency: string) {
    const id = o.organizationId ?? o.userId;
    return this.account(
      tx,
      `owner:${id}:payable`,
      'Dû au propriétaire',
      'LIABILITY',
      currency,
      o.organizationId ? { organizationId: id } : { userId: id },
    );
  }

  ownerReceivable(tx: Tx, o: { userId: string; organizationId: string | null }, currency: string) {
    const id = o.organizationId ?? o.userId;
    return this.account(
      tx,
      `owner:${id}:receivable`,
      'Commission due par le propriétaire',
      'ASSET',
      currency,
      o.organizationId ? { organizationId: id } : { userId: id },
    );
  }

  commission(tx: Tx, currency: string) {
    return this.account(tx, 'platform:commission', 'Commissions propriétaires', 'REVENUE', currency);
  }

  serviceFee(tx: Tx, currency: string) {
    return this.account(tx, 'platform:service_fee', 'Frais de service locataires', 'REVENUE', currency);
  }

  depositsHeld(tx: Tx, currency: string) {
    return this.account(tx, 'deposits:held', 'Cautions détenues', 'LIABILITY', currency);
  }

  async post(tx: Tx, journalRef: string, postings: Posting[], occurredAt = new Date()): Promise<void> {
    for (const p of postings) {
      if (p.amount === 0n) continue;
      if (p.amount < 0n) throw new Error('Écriture négative');
      await tx.ledgerEntry.create({
        data: {
          journalRef,
          debitAccountId: p.debit.id,
          creditAccountId: p.credit.id,
          amount: p.amount,
          currency: p.debit.currency,
          origin: p.origin,
          bookingId: p.bookingId ?? null,
          transactionId: p.transactionId ?? null,
          refundId: p.refundId ?? null,
          payoutId: p.payoutId ?? null,
          description: p.description,
          occurredAt,
        },
      });
    }
  }

  /** Contre-écriture exacte d'une écriture (la base vérifie l'inversion). */
  async reverse(tx: Tx, entryId: string, description: string) {
    const e = await tx.ledgerEntry.findUniqueOrThrow({ where: { id: entryId } });
    return tx.ledgerEntry.create({
      data: {
        journalRef: `reversal:${e.id}`,
        debitAccountId: e.creditAccountId,
        creditAccountId: e.debitAccountId,
        amount: e.amount,
        currency: e.currency,
        origin: 'REVERSAL',
        bookingId: e.bookingId,
        transactionId: e.transactionId,
        reversesEntryId: e.id,
        description,
        occurredAt: new Date(),
      },
    });
  }

  /** Solde signé dans le sens naturel du compte (actif et charge : débit − crédit). */
  async balance(accountId: string, db: Tx | PrismaService = this.prisma): Promise<bigint> {
    const acc = await db.ledgerAccount.findUniqueOrThrow({ where: { id: accountId } });
    const [d, c] = await Promise.all([
      db.ledgerEntry.aggregate({ where: { debitAccountId: accountId }, _sum: { amount: true } }),
      db.ledgerEntry.aggregate({ where: { creditAccountId: accountId }, _sum: { amount: true } }),
    ]);
    const debit = d._sum.amount ?? 0n;
    const credit = c._sum.amount ?? 0n;
    return acc.type === 'ASSET' || acc.type === 'EXPENSE' ? debit - credit : credit - debit;
  }

  /** Balance générale : total des débits = total des crédits, par devise. */
  async trialBalance() {
    const rows = await this.prisma.$queryRaw<
      { id: string; code: string; type: string; currency: string; debit: bigint; credit: bigint }[]
    >`
      SELECT a.id, a.code, a.type::text, a.currency,
        COALESCE((SELECT sum(amount) FROM ledger_entries e WHERE e."debitAccountId" = a.id), 0)::bigint AS debit,
        COALESCE((SELECT sum(amount) FROM ledger_entries e WHERE e."creditAccountId" = a.id), 0)::bigint AS credit
      FROM ledger_accounts a ORDER BY a.code`;
    const totals = new Map<string, { debit: bigint; credit: bigint }>();
    for (const r of rows) {
      const t = totals.get(r.currency) ?? { debit: 0n, credit: 0n };
      t.debit += r.debit;
      t.credit += r.credit;
      totals.set(r.currency, t);
    }
    return {
      accounts: rows.map((r) => ({
        ...r,
        debit: Number(r.debit),
        credit: Number(r.credit),
        balance: Number(r.type === 'ASSET' || r.type === 'EXPENSE' ? r.debit - r.credit : r.credit - r.debit),
      })),
      totals: [...totals.entries()].map(([currency, t]) => ({
        currency,
        debit: Number(t.debit),
        credit: Number(t.credit),
        balanced: t.debit === t.credit,
      })),
    };
  }
}
