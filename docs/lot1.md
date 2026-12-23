# Lot 1 · Fondations — note de livraison

- Date : 23 décembre 2026
- Feu vert : donné en conversation (« Tu peux continuer », le 23 décembre 2026), avec les propositions par défaut A-01 à A-28. **À confirmer par un écrit du commanditaire** pour satisfaire l'Annexe B, étape 7.

## Livré

| Élément | Où |
|---|---|
| Monorepo pnpm + Turborepo, configuration TypeScript/ESLint/Prettier partagée | `package.json`, `turbo.json`, `packages/config` |
| Codes d'erreur, rôles, permissions partagés | `packages/types` |
| API NestJS `/api/v1`, OpenAPI (`/api/docs` hors production), erreurs normalisées, identifiant de requête, helmet, CORS restrictif, limites de débit | `apps/api/src` |
| Configuration validée au démarrage ; SMS simulé interdit en staging et production | `apps/api/src/config/env.ts` |
| Authentification : inscription, OTP SMS, connexion, MFA TOTP, rafraîchissement rotatif avec détection de rejeu, déconnexion, mot de passe oublié, verrouillage | `apps/api/src/auth`, ADR 0002 |
| Autorisation : rôles de plateforme + MFA, organisations et membres, propriété | `apps/api/src/rbac`, `organizations`, ADR 0003 |
| Compte : `GET/PATCH /users/me`, vérifications, sessions | `apps/api/src/users` |
| Administration : comptes, statut, rôles, journaux (justification obligatoire) | `apps/api/src/admin` |
| Journal d'audit et journal d'administration, outbox transactionnel | `apps/api/src/audit` |
| Migrations `auth_otp_mfa` et `mfa_replay_guard` ; seed idempotent ; script d'amorçage du premier super administrateur | `apps/api/prisma`, `apps/api/src/scripts` |
| CI GitHub Actions : format, lint, typage, build, tests sur PostGIS, dérive du schéma, audit des dépendances, OpenAPI, image Docker | `.github/workflows/ci.yml`, `infra/api.Dockerfile` |

## Critères de réception

| Critère | Résultat |
|---|---|
| REC-001 Inscription et vérification | Parcours testé : `test/e2e/auth.e2e-spec.ts` |
| REC-002 Permissions, tests positifs et négatifs | `test/e2e/access.e2e-spec.ts` : visiteur, utilisateur, chaque rôle de plateforme, MFA, organisations, propriété |

État des tests au 23 décembre 2026 : 3 unitaires, 37 e2e, 9 tests de contraintes de base : tous verts. Audit des dépendances de production : aucune vulnérabilité connue (deux correctifs forcés par `pnpm.overrides` sur des dépendances de la CLI Prisma).

## Écarts et points ouverts

- **Clients web, back-office et mobile** : pas encore initialisés. Ils démarrent avec le lot 8 (à partir du lot 2, en continu), sur le client généré depuis l'OpenAPI.
- **Prestataire SMS** : à choisir (onglet Prestataires). Tant qu'il ne l'est pas, aucun environnement staging ou production ne peut démarrer, volontairement.
- **Limites de débit** : stockage en mémoire, suffisant pour une instance. Passage sur Redis avant d'exécuter plusieurs instances.
- **Déploiement staging** : la CI construit l'image mais ne la déploie pas ; à brancher une fois l'hébergeur choisi (§18.2).
- **Messages de validation** : en anglais (bibliothèque class-validator). Les clients affichent leurs propres textes à partir des codes d'erreur ; traduction côté API si nécessaire au lot 8.
- `DELETE /admin/users/:id/roles/:role` porte la justification dans le corps : à valider avec l'hébergeur (certains proxys ignorent le corps des DELETE).

## Démarrer en local

Voir le `README.md` à la racine.
