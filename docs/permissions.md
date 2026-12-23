# Rôles et permissions

> Généré par `node scripts/docs-permissions.mjs` depuis `packages/types/src/rbac.ts` (source de vérité recopiée en base par le seed et utilisée par les décorateurs de l'API). Ne pas modifier à la main.

## Rôles de plateforme (équipes FasoRent et partenaires)

Un compte sans rôle est un utilisateur ordinaire, à la fois locataire et propriétaire ; ses droits viennent de la propriété des ressources et de ses organisations. \* = second facteur (TOTP) obligatoire : sans lui, toute route protégée répond `MFA_ENROLLMENT_REQUIRED`.

| Rôle | Nom | MFA |
|---|---|---|
| `super_admin` | Super administrateur | obligatoire |
| `admin` | Administrateur opérationnel | obligatoire |
| `moderator` | Modérateur |  |
| `support` | Support |  |
| `finance_agent` | Agent financier | obligatoire |
| `analyst` | Analyste |  |
| `delivery_partner` | Partenaire de livraison |  |

## Matrice permissions × rôles

| Permission | Description | `super_admin`\* | `admin`\* | `moderator` | `support` | `finance_agent`\* | `analyst` | `delivery_partner` |
|---|---|:-:|:-:|:-:|:-:|:-:|:-:|:-:|
| `users.read` | Consulter les comptes utilisateurs | ✔ | ✔ | ✔ | ✔ |  |  |  |
| `users.suspend` | Suspendre ou réactiver un compte | ✔ | ✔ |  |  |  |  |  |
| `roles.assign` | Attribuer ou retirer un rôle de plateforme | ✔ |  |  |  |  |  |  |
| `audit.read` | Consulter les journaux d'audit et d'administration | ✔ | ✔ |  |  |  |  |  |
| `organizations.read_all` | Consulter toutes les organisations | ✔ | ✔ |  |  |  |  |  |
| `verifications.review` | Examiner les vérifications d'identité et d'entreprise | ✔ | ✔ | ✔ |  |  |  |  |
| `categories.manage` | Créer et modifier catégories et attributs | ✔ | ✔ |  |  |  |  |  |
| `listings.moderate` | Modérer les annonces | ✔ | ✔ | ✔ |  |  |  |  |
| `reports.handle` | Traiter les signalements | ✔ | ✔ | ✔ |  |  |  |  |
| `support.tickets` | Assister les utilisateurs et suivre les tickets | ✔ | ✔ |  | ✔ |  |  |  |
| `bookings.read_all` | Consulter toutes les réservations | ✔ | ✔ |  | ✔ | ✔ |  |  |
| `payments.read` | Consulter les paiements | ✔ |  |  |  | ✔ |  |  |
| `refunds.approve` | Approuver un remboursement | ✔ |  |  |  | ✔ |  |  |
| `payouts.approve` | Approuver un versement | ✔ |  |  |  | ✔ |  |  |
| `commissions.manage` | Gérer les règles de commission | ✔ |  |  |  |  |  |  |
| `reconciliation.manage` | Traiter le rapprochement financier | ✔ |  |  |  | ✔ |  |  |
| `disputes.decide` | Statuer sur un litige | ✔ | ✔ |  |  |  |  |  |
| `settings.manage` | Modifier la configuration de la plateforme | ✔ |  |  |  |  |  |  |
| `analytics.read` | Consulter les statistiques agrégées | ✔ | ✔ |  |  |  | ✔ |  |
| `deliveries.handle` | Prendre en charge des livraisons | ✔ |  |  |  |  |  | ✔ |

## Rôles dans une organisation (espace professionnel)

Un membre rattaché à une agence ne voit et ne gère que les annonces et réservations de son agence.

| Capacité | `OWNER` | `MANAGER` | `AGENT` | `ACCOUNTANT` | `VIEWER` |
|---|:-:|:-:|:-:|:-:|:-:|
| `org.view` | ✔ | ✔ | ✔ | ✔ | ✔ |
| `org.members.manage` | ✔ | ✔ |  |  |  |
| `org.listings.manage` | ✔ | ✔ | ✔ |  |  |
| `org.bookings.manage` | ✔ | ✔ | ✔ |  |  |
| `org.finances.view` | ✔ | ✔ |  | ✔ |  |
| `org.settings.manage` | ✔ |  |  |  |  |

## Règles transverses

- Toute décision du back-office porte une justification (10 à 500 caractères) et est inscrite au journal d'administration, immuable en base (trigger).
- Un agent ne valide jamais sa propre demande (versement, remboursement) : contrôlé côté serveur.
- La consultation d'une pièce d'identité est journalisée (qui, quand, quel document).
- Le menu du back-office n'affiche que les écrans permis ; le serveur refuse de toute façon le reste (403).
