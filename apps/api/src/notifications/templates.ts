import { NotificationChannel } from '@prisma/client';

export type Audience = 'renter' | 'owner' | 'both' | 'recipient' | 'subject' | 'payee';

export interface Template {
  audience: Audience;
  title: string;
  body: (ref: string) => string;
  /** Canaux par défaut en plus de la notification interne ; chacun peut être coupé dans les préférences. */
  channels: NotificationChannel[];
}

const both = 'both' as const;

/**
 * Événements notifiés (§8.2) : réservations, paiements, contrats, début et fin de location, retards,
 * litiges, remboursements, versements. Le SMS est réservé à ce qui demande une action rapide.
 */
export const TEMPLATES: Record<string, Template> = {
  'booking.created': {
    audience: 'owner',
    title: 'Nouvelle réservation',
    body: (r) => `Nouvelle réservation ${r} sur FasoRent. Ouvrez l'application pour la consulter.`,
    channels: ['PUSH', 'SMS'],
  },
  'booking.awaiting_payment': {
    audience: 'renter',
    title: 'Demande acceptée',
    body: (r) => `Votre demande ${r} est acceptée : payez pour la confirmer.`,
    channels: ['PUSH', 'SMS'],
  },
  'booking.confirmed': {
    audience: both,
    title: 'Réservation confirmée',
    body: (r) => `La réservation ${r} est confirmée. Le contrat est à signer dans l'application.`,
    channels: ['PUSH', 'SMS', 'EMAIL'],
  },
  'booking.rejected': {
    audience: 'renter',
    title: 'Demande refusée',
    body: (r) => `Votre demande ${r} a été refusée par le propriétaire.`,
    channels: ['PUSH'],
  },
  'booking.cancelled': {
    audience: both,
    title: 'Réservation annulée',
    body: (r) => `La réservation ${r} est annulée.`,
    channels: ['PUSH', 'SMS', 'EMAIL'],
  },
  'booking.expired': {
    audience: both,
    title: 'Réservation expirée',
    body: (r) => `La réservation ${r} a expiré faute de réponse ou de paiement.`,
    channels: ['PUSH'],
  },
  'booking.active': {
    audience: both,
    title: 'Location commencée',
    body: (r) => `La location ${r} a commencé.`,
    channels: ['PUSH'],
  },
  'booking.overdue': {
    audience: both,
    title: 'Retour en retard',
    body: (r) => `La location ${r} est en retard de restitution.`,
    channels: ['PUSH', 'SMS'],
  },
  'booking.completed': {
    audience: both,
    title: 'Location terminée',
    body: (r) => `La location ${r} est terminée. Laissez un avis.`,
    channels: ['PUSH'],
  },
  'booking.disputed': {
    audience: both,
    title: 'Litige ouvert',
    body: (r) => `Un litige est ouvert sur la réservation ${r}.`,
    channels: ['PUSH', 'SMS', 'EMAIL'],
  },
  'booking.extended': {
    audience: both,
    title: 'Prolongation',
    body: (r) => `Une prolongation a été demandée ou décidée pour ${r}.`,
    channels: ['PUSH'],
  },
  'booking.late_penalty': {
    audience: 'renter',
    title: 'Pénalité de retard',
    body: (r) => `Une pénalité de retard est proposée pour ${r}.`,
    channels: ['PUSH', 'EMAIL'],
  },
  'contract.generated': {
    audience: both,
    title: 'Contrat à signer',
    body: (r) => `Le contrat de ${r} est prêt à signer.`,
    channels: ['PUSH'],
  },
  'contract.signed': {
    audience: both,
    title: 'Contrat signé',
    body: (r) => `Le contrat de ${r} a reçu une signature.`,
    channels: [],
  },
  'payment.succeeded': {
    audience: 'renter',
    title: 'Paiement reçu',
    body: (r) => `Paiement reçu pour ${r}.`,
    channels: ['PUSH', 'EMAIL'],
  },
  'payment.direct.confirmed': {
    audience: 'renter',
    title: 'Paiement confirmé',
    body: (r) => `Le propriétaire confirme votre paiement pour ${r}.`,
    channels: ['PUSH'],
  },
  'refund.succeeded': {
    audience: 'renter',
    title: 'Remboursement effectué',
    body: (r) => `Remboursement effectué pour ${r}.`,
    channels: ['PUSH', 'SMS', 'EMAIL'],
  },
  'deposit.settled': {
    audience: both,
    title: 'Caution réglée',
    body: (r) => `La caution de ${r} a été réglée.`,
    channels: ['PUSH', 'EMAIL'],
  },
  'payout.paid': {
    audience: 'payee',
    title: 'Versement effectué',
    body: () => 'Votre versement FasoRent a été effectué.',
    channels: ['PUSH', 'SMS', 'EMAIL'],
  },
  'message.created': {
    audience: 'recipient',
    title: 'Nouveau message',
    body: () => 'Vous avez reçu un nouveau message sur FasoRent.',
    channels: ['PUSH'],
  },
  'review.published': {
    audience: 'subject',
    title: 'Nouvel avis',
    body: (r) => `Un avis a été publié sur la location ${r}.`,
    channels: ['PUSH'],
  },
  'dispute.decided': {
    audience: both,
    title: 'Décision de litige',
    body: (r) => `Une décision a été rendue dans le litige sur ${r}.`,
    channels: ['PUSH', 'SMS', 'EMAIL'],
  },
  'dispute.info_requested': {
    audience: both,
    title: 'Litige : information demandée',
    body: (r) => `L'équipe FasoRent demande des informations sur le litige ${r}.`,
    channels: ['PUSH', 'SMS'],
  },
  'moderation.warned': {
    audience: 'subject',
    title: 'Avertissement',
    body: () => 'Un contenu que vous avez publié a fait l’objet d’un avertissement de la modération.',
    channels: ['PUSH', 'EMAIL'],
  },
};
