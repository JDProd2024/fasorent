# ADR 0003 — Autorisation : rôles de plateforme, appartenance, propriété

- Statut : accepté (lot 1, 23 décembre 2026)
- Références : §2, §9.3, §14.1 ; A-05, A-25

## Décision

Trois mécanismes, tous vérifiés côté serveur pour chaque opération :

1. **Rôles de plateforme** (équipes FasoRent et partenaires) : `super_admin`, `admin`, `moderator`, `support`, `finance_agent`, `analyst` (A-05), `delivery_partner` (A-25). Définis dans `packages/types/src/rbac.ts`, recopiés en base par le seed. Une route déclare `@RequirePermissions(...)` ; le `PermissionsGuard` refuse avec `FORBIDDEN`, ou avec `MFA_REQUIRED` / `MFA_ENROLLMENT_REQUIRED` quand seuls des rôles MFA accordent la permission et que la session n'est pas MFA.
2. **Appartenance à une organisation** : `OWNER`, `MANAGER`, `AGENT`, `ACCOUNTANT`, `VIEWER`, chacun avec des capacités (`ORG_ROLE_CAPABILITIES`). Seul un propriétaire gère le rôle propriétaire ; une organisation garde toujours au moins un propriétaire (verrou `FOR UPDATE`).
3. **Propriété de la ressource** : vérifiée dans le service, qui connaît la ressource (sessions au lot 1 ; annonces, réservations et paiements ensuite).

Un compte sans rôle de plateforme est un utilisateur ordinaire, à la fois locataire et propriétaire.

**Non-membre ou non-propriétaire : 404, pas 403.** On ne révèle pas l'existence d'une ressource à qui n'y a pas accès. Un membre dont le rôle ne suffit pas reçoit 403.

**Moindre privilège** : personne ne modifie ses propres rôles ni son propre statut ; chaque action d'administration exige une justification (10 caractères minimum), écrite dans `admin_actions` (ajout seul) dans la même transaction que l'action.

## Conséquences

- La matrice rôle × permission est testée de bout en bout à partir de la même définition (EX-05).
- Ajouter une permission : l'ajouter dans `rbac.ts`, relancer le seed (idempotent, retire aussi les permissions supprimées).
