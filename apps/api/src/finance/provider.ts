import { createHmac, randomUUID, timingSafeEqual } from 'node:crypto';

/**
 * Couche d'abstraction des prestataires de paiement (§6.2, EX-26). Le métier ne connaît que cette
 * interface ; chaque prestataire agréé (A-13) aura son adaptateur. Seul l'adaptateur « sandbox »
 * existe tant qu'aucun contrat n'est signé : il simule un agrégateur Mobile Money avec paiement
 * fractionné, webhooks signés en HMAC et relevé de rapprochement.
 */
export type ProviderStatus = 'PENDING' | 'SUCCEEDED' | 'FAILED' | 'CANCELLED' | 'EXPIRED';

export interface InitializeInput {
  amount: bigint;
  currency: string;
  reference: string; // identifiant interne de la transaction
  payerPhone: string;
  description: string;
}

export interface InitializeResult {
  providerReference: string;
  status: ProviderStatus;
  /** Instructions à afficher (code USSD, lien de paiement…). */
  instructions: { type: 'ussd' | 'redirect'; value: string };
}

export interface VerifyResult {
  status: ProviderStatus;
  amount: bigint;
  currency: string;
}

export interface WebhookEvent {
  eventId: string;
  providerReference: string;
  kind: 'payment' | 'refund' | 'payout';
}

export interface StatementLine {
  providerReference: string;
  amount: bigint;
  currency: string;
  occurredAt: Date;
}

export interface PaymentProviderAdapter {
  readonly key: string;
  readonly supportsEscrow: boolean;
  initialize(input: InitializeInput): Promise<InitializeResult>;
  verify(providerReference: string): Promise<VerifyResult>;
  refund(
    providerReference: string,
    amount: bigint,
    idempotencyKey: string,
  ): Promise<{ reference: string; status: ProviderStatus }>;
  payout(
    destination: { providerKey: string; tokenRef: string | null },
    amount: bigint,
    currency: string,
    idempotencyKey: string,
  ): Promise<{ reference: string; status: ProviderStatus }>;
  /** Authentifie le webhook (signature sur le corps brut) et en extrait l'événement. */
  parseWebhook(headers: Record<string, string | string[] | undefined>, rawBody: Buffer): WebhookEvent | null;
  statement(from: Date, to: Date): Promise<StatementLine[]>;
}

export const PAYMENT_PROVIDER = Symbol('PAYMENT_PROVIDER');
export const SANDBOX_KEY = 'sandbox';

interface SandboxPayment {
  amount: bigint;
  currency: string;
  status: ProviderStatus;
  refunded: bigint;
  occurredAt: Date;
}

/** Prestataire simulé (développement, tests, recette). Refusé au démarrage en staging et production. */
export class SandboxProvider implements PaymentProviderAdapter {
  readonly key = SANDBOX_KEY;
  readonly supportsEscrow = true;
  private readonly payments = new Map<string, SandboxPayment>();
  private readonly idem = new Map<string, { reference: string; status: ProviderStatus }>();

  constructor(private readonly secret: string) {}

  async initialize(input: InitializeInput): Promise<InitializeResult> {
    if (input.amount <= 0n) throw new Error('Montant invalide');
    const providerReference = `sbx_${randomUUID()}`;
    this.payments.set(providerReference, {
      amount: input.amount,
      currency: input.currency,
      status: 'PENDING',
      refunded: 0n,
      occurredAt: new Date(),
    });
    return {
      providerReference,
      status: 'PENDING',
      instructions: { type: 'ussd', value: `*144*4*6*${Number(input.amount)}#` },
    };
  }

  async verify(providerReference: string): Promise<VerifyResult> {
    const p = this.payments.get(providerReference);
    if (!p) return { status: 'FAILED', amount: 0n, currency: 'XOF' };
    return { status: p.status, amount: p.amount, currency: p.currency };
  }

  async refund(providerReference: string, amount: bigint, idempotencyKey: string) {
    const done = this.idem.get(idempotencyKey);
    if (done) return done;
    const p = this.payments.get(providerReference);
    if (!p || p.status !== 'SUCCEEDED' || p.refunded + amount > p.amount)
      throw new Error('Remboursement refusé par le prestataire');
    p.refunded += amount;
    const r = { reference: `sbx_rf_${randomUUID()}`, status: 'SUCCEEDED' as const };
    this.idem.set(idempotencyKey, r);
    return r;
  }

  async payout(
    _dest: { providerKey: string; tokenRef: string | null },
    amount: bigint,
    _currency: string,
    idempotencyKey: string,
  ) {
    const done = this.idem.get(idempotencyKey);
    if (done) return done;
    if (amount <= 0n) throw new Error('Montant invalide');
    const r = { reference: `sbx_po_${randomUUID()}`, status: 'SUCCEEDED' as const };
    this.idem.set(idempotencyKey, r);
    return r;
  }

  parseWebhook(headers: Record<string, string | string[] | undefined>, rawBody: Buffer): WebhookEvent | null {
    const sig = String(headers['x-sandbox-signature'] ?? '');
    const expected = this.sign(rawBody);
    const given = Buffer.from(sig, 'hex');
    if (given.length !== expected.length || !timingSafeEqual(given, expected)) return null;
    const body = JSON.parse(rawBody.toString('utf8')) as { id?: string; reference?: string; type?: string };
    if (!body.id || !body.reference) return null;
    return {
      eventId: body.id,
      providerReference: body.reference,
      kind: body.type === 'refund' ? 'refund' : body.type === 'payout' ? 'payout' : 'payment',
    };
  }

  async statement(from: Date, to: Date): Promise<StatementLine[]> {
    return [...this.payments.entries()]
      .filter(([, p]) => p.status === 'SUCCEEDED' && p.occurredAt >= from && p.occurredAt < to)
      .map(([providerReference, p]) => ({
        providerReference,
        amount: p.amount,
        currency: p.currency,
        occurredAt: p.occurredAt,
      }));
  }

  // ───── Outils de simulation (route de développement et tests) ─────

  sign(rawBody: Buffer): Buffer {
    return createHmac('sha256', this.secret).update(rawBody).digest();
  }

  /** Le payeur valide sur son téléphone : le prestataire passe le paiement à l'état voulu. */
  simulate(providerReference: string, status: 'SUCCEEDED' | 'FAILED', amount?: bigint): boolean {
    const p = this.payments.get(providerReference);
    if (!p || p.status !== 'PENDING') return false;
    p.status = status;
    if (amount !== undefined) p.amount = amount;
    p.occurredAt = new Date();
    return true;
  }

  /** Corps et signature du webhook que le prestataire enverrait. */
  webhook(providerReference: string, type: 'payment' | 'refund' = 'payment', id = `evt_${randomUUID()}`) {
    const body = Buffer.from(JSON.stringify({ id, type, reference: providerReference }));
    return { body, signature: this.sign(body).toString('hex') };
  }
}
