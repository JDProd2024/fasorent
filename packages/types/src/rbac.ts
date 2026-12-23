/**
 * Rôles de plateforme et permissions (§2, §9.3, A-05, A-25).
 *
 * Un compte sans rôle de plateforme est un utilisateur ordinaire : il peut être à la fois
 * locataire et propriétaire, ses droits sur une ressource viennent de la propriété
 * (contrôle par ressource) ou de son appartenance à une organisation (OrgRole).
 * Les rôles ci-dessous ne concernent que les équipes FasoRent et les partenaires.
 *
 * Cette table est la source de vérité : le seed la recopie en base (roles, permissions,
 * role_permissions) et l'API s'y réfère dans ses décorateurs.
 */
export const Permission = {
  USERS_READ: 'users.read',
  USERS_SUSPEND: 'users.suspend',
  ROLES_ASSIGN: 'roles.assign',
  AUDIT_READ: 'audit.read',
  ORGANIZATIONS_READ_ALL: 'organizations.read_all',
  VERIFICATIONS_REVIEW: 'verifications.review',
  CATEGORIES_MANAGE: 'categories.manage',
  LISTINGS_MODERATE: 'listings.moderate',
  REPORTS_HANDLE: 'reports.handle',
  SUPPORT_TICKETS: 'support.tickets',
  BOOKINGS_READ_ALL: 'bookings.read_all',
  PAYMENTS_READ: 'payments.read',
  REFUNDS_APPROVE: 'refunds.approve',
  PAYOUTS_APPROVE: 'payouts.approve',
  COMMISSIONS_MANAGE: 'commissions.manage',
  RECONCILIATION_MANAGE: 'reconciliation.manage',
  DISPUTES_DECIDE: 'disputes.decide',
  SETTINGS_MANAGE: 'settings.manage',
  ANALYTICS_READ: 'analytics.read',
  DELIVERIES_HANDLE: 'deliveries.handle',
} as const;

export type Permission = (typeof Permission)[keyof typeof Permission];

export const PERMISSION_DESCRIPTIONS: Record<Permission, string> = {
  'users.read': 'Consulter les comptes utilisateurs',
  'users.suspend': 'Suspendre ou réactiver un compte',
  'roles.assign': 'Attribuer ou retirer un rôle de plateforme',
  'audit.read': "Consulter les journaux d'audit et d'administration",
  'organizations.read_all': 'Consulter toutes les organisations',
  'verifications.review': "Examiner les vérifications d'identité et d'entreprise",
  'categories.manage': 'Créer et modifier catégories et attributs',
  'listings.moderate': 'Modérer les annonces',
  'reports.handle': 'Traiter les signalements',
  'support.tickets': 'Assister les utilisateurs et suivre les tickets',
  'bookings.read_all': 'Consulter toutes les réservations',
  'payments.read': 'Consulter les paiements',
  'refunds.approve': 'Approuver un remboursement',
  'payouts.approve': 'Approuver un versement',
  'commissions.manage': 'Gérer les règles de commission',
  'reconciliation.manage': 'Traiter le rapprochement financier',
  'disputes.decide': 'Statuer sur un litige',
  'settings.manage': 'Modifier la configuration de la plateforme',
  'analytics.read': 'Consulter les statistiques agrégées',
  'deliveries.handle': 'Prendre en charge des livraisons',
};

export const RoleKey = {
  SUPER_ADMIN: 'super_admin',
  ADMIN: 'admin',
  MODERATOR: 'moderator',
  SUPPORT: 'support',
  FINANCE_AGENT: 'finance_agent',
  ANALYST: 'analyst',
  DELIVERY_PARTNER: 'delivery_partner',
} as const;

export type RoleKey = (typeof RoleKey)[keyof typeof RoleKey];

export interface RoleDefinition {
  key: RoleKey;
  name: string;
  /** MFA TOTP obligatoire pour exercer les permissions de ce rôle (§14.1, §17). */
  requiresMfa: boolean;
  permissions: readonly Permission[];
}

const P = Permission;

export const ROLES: readonly RoleDefinition[] = [
  {
    key: 'super_admin',
    name: 'Super administrateur',
    requiresMfa: true,
    permissions: Object.values(P),
  },
  {
    key: 'admin',
    name: 'Administrateur opérationnel',
    requiresMfa: true,
    permissions: [
      P.USERS_READ,
      P.USERS_SUSPEND,
      P.AUDIT_READ,
      P.ORGANIZATIONS_READ_ALL,
      P.VERIFICATIONS_REVIEW,
      P.CATEGORIES_MANAGE,
      P.LISTINGS_MODERATE,
      P.REPORTS_HANDLE,
      P.SUPPORT_TICKETS,
      P.BOOKINGS_READ_ALL,
      P.DISPUTES_DECIDE,
      P.ANALYTICS_READ,
    ],
  },
  {
    key: 'moderator',
    name: 'Modérateur',
    requiresMfa: false,
    permissions: [P.USERS_READ, P.LISTINGS_MODERATE, P.REPORTS_HANDLE, P.VERIFICATIONS_REVIEW],
  },
  {
    key: 'support',
    name: 'Support',
    // Aucun accès financier (§2) : ni payments.read, ni refunds, ni payouts.
    requiresMfa: false,
    permissions: [P.USERS_READ, P.SUPPORT_TICKETS, P.BOOKINGS_READ_ALL],
  },
  {
    key: 'finance_agent',
    name: 'Agent financier',
    requiresMfa: true,
    permissions: [
      P.PAYMENTS_READ,
      P.REFUNDS_APPROVE,
      P.PAYOUTS_APPROVE,
      P.RECONCILIATION_MANAGE,
      P.BOOKINGS_READ_ALL,
    ],
  },
  {
    key: 'analyst',
    name: 'Analyste',
    // A-05 : lecture seule sur données agrégées.
    requiresMfa: false,
    permissions: [P.ANALYTICS_READ],
  },
  {
    key: 'delivery_partner',
    name: 'Partenaire de livraison',
    // A-25 : un compte avec un rôle, sans intégration API en V1.
    requiresMfa: false,
    permissions: [P.DELIVERIES_HANDLE],
  },
];

/** Rôles d'une organisation (table organization_members.role) et ce qu'ils permettent. */
export const OrgRoleKey = {
  OWNER: 'OWNER',
  MANAGER: 'MANAGER',
  AGENT: 'AGENT',
  ACCOUNTANT: 'ACCOUNTANT',
  VIEWER: 'VIEWER',
} as const;

export type OrgRoleKey = (typeof OrgRoleKey)[keyof typeof OrgRoleKey];

export const OrgCapability = {
  VIEW: 'org.view',
  MANAGE_MEMBERS: 'org.members.manage',
  MANAGE_LISTINGS: 'org.listings.manage',
  MANAGE_BOOKINGS: 'org.bookings.manage',
  VIEW_FINANCES: 'org.finances.view',
  MANAGE_SETTINGS: 'org.settings.manage',
} as const;

export type OrgCapability = (typeof OrgCapability)[keyof typeof OrgCapability];

const C = OrgCapability;

export const ORG_ROLE_CAPABILITIES: Record<OrgRoleKey, readonly OrgCapability[]> = {
  OWNER: Object.values(C),
  MANAGER: [C.VIEW, C.MANAGE_MEMBERS, C.MANAGE_LISTINGS, C.MANAGE_BOOKINGS, C.VIEW_FINANCES],
  AGENT: [C.VIEW, C.MANAGE_LISTINGS, C.MANAGE_BOOKINGS],
  ACCOUNTANT: [C.VIEW, C.VIEW_FINANCES],
  VIEWER: [C.VIEW],
};
