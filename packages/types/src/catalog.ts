/**
 * Règles du catalogue partagées entre l'API et les clients (A-06, §3.5).
 */
export const MEDIA_LIMITS = {
  LISTING_PHOTO: {
    maxBytes: 10 * 1024 * 1024,
    mimeTypes: ['image/jpeg', 'image/png', 'image/webp'],
    perListing: 20,
  },
  LISTING_VIDEO: { maxBytes: 100 * 1024 * 1024, mimeTypes: ['video/mp4'], perListing: 1, maxDurationSec: 60 },
  DOCUMENT: {
    maxBytes: 10 * 1024 * 1024,
    mimeTypes: ['application/pdf', 'image/jpeg', 'image/png'],
    perListing: 10,
  },
  AVATAR: { maxBytes: 5 * 1024 * 1024, mimeTypes: ['image/jpeg', 'image/png', 'image/webp'], perListing: 0 },
  /** Constats, preuves de remise, de paiement direct et de litige : toujours privés. */
  EVIDENCE: {
    maxBytes: 10 * 1024 * 1024,
    mimeTypes: ['image/jpeg', 'image/png', 'image/webp', 'application/pdf'],
    perListing: 0,
  },
} as const;

export type MediaPurposeKey = keyof typeof MEDIA_LIMITS;

/** Statuts d'annonce (§3.5) ; la suppression logique se lit sur deletedAt. */
export const ListingStatus = {
  DRAFT: 'DRAFT',
  SUBMITTED: 'SUBMITTED',
  IN_REVIEW: 'IN_REVIEW',
  PUBLISHED: 'PUBLISHED',
  REFUSED: 'REFUSED',
  SUSPENDED: 'SUSPENDED',
  ARCHIVED: 'ARCHIVED',
} as const;

export type ListingStatus = (typeof ListingStatus)[keyof typeof ListingStatus];

/** Qui déclenche une transition : le propriétaire de l'annonce ou la modération. */
export type ListingActor = 'owner' | 'moderator';

export type ListingAction =
  | 'submit'
  | 'withdraw'
  | 'archive'
  | 'unarchive'
  | 'review'
  | 'approve'
  | 'refuse'
  | 'suspend'
  | 'restore'
  | 'material_edit';

/**
 * Machine à états des annonces : toute transition absente de cette table est refusée côté
 * serveur (INVALID_TRANSITION), §12.1.
 */
export const LISTING_TRANSITIONS: Record<
  ListingAction,
  { actor: ListingActor; from: readonly ListingStatus[]; to: ListingStatus }
> = {
  submit: { actor: 'owner', from: ['DRAFT', 'REFUSED'], to: 'SUBMITTED' },
  withdraw: { actor: 'owner', from: ['SUBMITTED'], to: 'DRAFT' },
  archive: { actor: 'owner', from: ['DRAFT', 'PUBLISHED', 'REFUSED'], to: 'ARCHIVED' },
  unarchive: { actor: 'owner', from: ['ARCHIVED'], to: 'DRAFT' },
  // Modifier titre, description, catégorie ou photos d'une annonce publiée la renvoie en modération.
  material_edit: { actor: 'owner', from: ['PUBLISHED'], to: 'SUBMITTED' },
  review: { actor: 'moderator', from: ['SUBMITTED'], to: 'IN_REVIEW' },
  approve: { actor: 'moderator', from: ['SUBMITTED', 'IN_REVIEW'], to: 'PUBLISHED' },
  refuse: { actor: 'moderator', from: ['SUBMITTED', 'IN_REVIEW'], to: 'REFUSED' },
  suspend: { actor: 'moderator', from: ['PUBLISHED'], to: 'SUSPENDED' },
  restore: { actor: 'moderator', from: ['SUSPENDED'], to: 'PUBLISHED' },
};

/** Drapeau qui ouvre les catégories réglementées (A-02) ; fermé tant que la liste n'est pas validée. */
export const FLAG_REGULATED_CATEGORIES = 'catalog.regulated_categories';
