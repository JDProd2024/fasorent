/**
 * Cycle de réservation (§5.1, §5.2, A-10). Une seule table de transitions, partagée par l'API
 * et les clients : toute transition absente est refusée (INVALID_TRANSITION).
 *
 * ACCEPTED n'est pas utilisé : l'acceptation mène directement à AWAITING_PAYMENT (paiement par la
 * plateforme) ou à CONFIRMED (paiement direct déclaré, §6.1). EXPIRED couvre les délais dépassés
 * (A-09) ; les remboursements ont leur propre statut financier (table refunds).
 */
export const BookingStatus = {
  DRAFT: 'DRAFT',
  PENDING_OWNER: 'PENDING_OWNER',
  ACCEPTED: 'ACCEPTED',
  AWAITING_PAYMENT: 'AWAITING_PAYMENT',
  CONFIRMED: 'CONFIRMED',
  ACTIVE: 'ACTIVE',
  OVERDUE: 'OVERDUE',
  COMPLETED: 'COMPLETED',
  CANCELLED: 'CANCELLED',
  REJECTED: 'REJECTED',
  EXPIRED: 'EXPIRED',
  DISPUTED: 'DISPUTED',
} as const;
export type BookingStatus = (typeof BookingStatus)[keyof typeof BookingStatus];

export type BookingActor = 'renter' | 'owner' | 'system' | 'admin';

export type BookingAction =
  | 'accept'
  | 'reject'
  | 'cancel'
  | 'pay'
  | 'expire'
  | 'start'
  | 'overdue'
  | 'complete'
  | 'dispute'
  | 'resolve';

const S = BookingStatus;

export const BOOKING_TRANSITIONS: Record<
  BookingAction,
  { actors: readonly BookingActor[]; from: readonly BookingStatus[]; to: BookingStatus | 'by_payment' }
> = {
  accept: { actors: ['owner'], from: [S.PENDING_OWNER], to: 'by_payment' },
  reject: { actors: ['owner'], from: [S.PENDING_OWNER], to: S.REJECTED },
  cancel: {
    actors: ['renter', 'owner', 'admin'],
    from: [S.PENDING_OWNER, S.AWAITING_PAYMENT, S.CONFIRMED],
    to: S.CANCELLED,
  },
  pay: { actors: ['system'], from: [S.AWAITING_PAYMENT], to: S.CONFIRMED },
  expire: { actors: ['system'], from: [S.PENDING_OWNER, S.AWAITING_PAYMENT], to: S.EXPIRED },
  start: { actors: ['owner', 'renter'], from: [S.CONFIRMED], to: S.ACTIVE },
  overdue: { actors: ['system'], from: [S.ACTIVE], to: S.OVERDUE },
  complete: { actors: ['owner', 'renter'], from: [S.ACTIVE, S.OVERDUE], to: S.COMPLETED },
  dispute: { actors: ['renter', 'owner'], from: [S.ACTIVE, S.OVERDUE, S.COMPLETED], to: S.DISPUTED },
  resolve: { actors: ['admin'], from: [S.DISPUTED], to: S.COMPLETED },
};

/** Statuts qui occupent encore les unités (blocage temporaire ou réservation ferme). */
export const BOOKING_HOLDING: readonly BookingStatus[] = [S.PENDING_OWNER, S.AWAITING_PAYMENT];
export const BOOKING_FIRM: readonly BookingStatus[] = [S.CONFIRMED, S.ACTIVE, S.OVERDUE];
export const BOOKING_TERMINAL: readonly BookingStatus[] = [S.COMPLETED, S.CANCELLED, S.REJECTED, S.EXPIRED];

/**
 * Politique d'annulation (A-11) : paliers triés du plus long au plus court délai avant le début.
 * Le premier palier dont le délai est atteint fixe la part remboursée du sous-total.
 */
export interface CancellationTier {
  minHoursBefore: number;
  refundBps: number;
}
export interface CancellationRules {
  tiers: CancellationTier[];
  serviceFeeRefundable: boolean;
}

export const DEFAULT_CANCELLATION_POLICIES: Record<string, { name: string; rules: CancellationRules }> = {
  flexible: {
    name: 'Souple',
    rules: {
      tiers: [
        { minHoursBefore: 24, refundBps: 10_000 },
        { minHoursBefore: 0, refundBps: 5_000 },
      ],
      serviceFeeRefundable: false,
    },
  },
  moderate: {
    name: 'Modérée',
    rules: {
      tiers: [
        { minHoursBefore: 120, refundBps: 10_000 },
        { minHoursBefore: 24, refundBps: 5_000 },
        { minHoursBefore: 0, refundBps: 0 },
      ],
      serviceFeeRefundable: false,
    },
  },
  strict: {
    name: 'Stricte',
    rules: {
      tiers: [
        { minHoursBefore: 336, refundBps: 10_000 },
        { minHoursBefore: 168, refundBps: 5_000 },
        { minHoursBefore: 0, refundBps: 0 },
      ],
      serviceFeeRefundable: false,
    },
  },
};

/** Valeurs par défaut du commanditaire (§18.1, A-15, A-21), modifiables en base. */
export const DEFAULT_OWNER_COMMISSION_BPS = 1_000;
export const DEFAULT_RENTER_SERVICE_FEE_BPS = 500;
export const SETTING_RENTER_KYC_THRESHOLD = 'booking.renter_kyc_threshold';
export const DEFAULT_RENTER_KYC_THRESHOLD = 500_000;
/** Pénalité de retard (A-12) : tarif journalier par jour entamé, plafonnée à ce nombre de jours. */
export const LATE_PENALTY_MAX_DAYS = 7;

/** Compte technique auteur des données de référence et des actions automatiques. */
export const SYSTEM_USER_ID = '00000000-0000-7000-8000-000000000001';
