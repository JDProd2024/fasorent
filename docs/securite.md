# Rapport de sécurité (§14, REC-026)

État au 23 décembre 2026. Ce rapport décrit les contrôles en place et le résultat des vérifications automatiques. **Il ne remplace pas l'audit externe** (test d'intrusion) prévu au registre des validations (§5), condition de la réception du lot 9.

## Résultat des vérifications

| Vérification | Résultat |
|---|---|
| `pnpm audit --prod` (bloquant en CI au niveau « high ») | 0 critique ; 1 « high » et 2 « moderate » dans l'outillage de build d'Expo (voir exceptions) ; rien dans le code exécuté en production |
| `pnpm audit` (avec outils de développement) | + 5 « moderate » dans la CLI Nest (glob, minimatch) : outil de développement |
| En-têtes HTTP de l'API, du site et du back-office | vérifiés (tableau ci-dessous) ; test automatique sur le site |
| Tests de sécurité fonctionnels | e2e de l'API : authentification, MFA, refresh rotatif et réutilisation détectée, verrouillage, contrôle par ressource, rôles, idempotence, webhooks signés, téléversements |

### Exceptions documentées

| Avis | Paquet | Chemin | Justification | Échéance |
|---|---|---|---|---|
| GHSA-rwwr-mcmf-whxp (high) | plist < 5.0.1 | expo → @expo/config-plugins → xcode → simple-plist | utilisé seulement à la génération du projet iOS, sur des fichiers du dépôt ; jamais dans l'application ni sur les serveurs. plist 5 est ESM seul : forcer la version casserait simple-plist. Ignoré dans `package.json` (`pnpm.auditConfig.ignoreGhsas`). | retirer à la prochaine version d'Expo qui l'intègre |
| GHSA-g3hv-75wg-m249, GHSA-c859-jr93-m5j4 (moderate) | minimatch | expo → @expo/fingerprint ; @nestjs/cli → glob | motifs de fichiers du dépôt, au build | mises à jour mensuelles |

## En-têtes servis

| En-tête | API | Site | Back-office |
|---|---|---|---|
| Content-Security-Policy | `default-src 'self'`… (helmet) | `default-src 'self'`, `frame-ancestors 'none'`, `object-src 'none'` | idem |
| Strict-Transport-Security | 1 an, sous-domaines | 1 an, sous-domaines | 1 an, sous-domaines |
| X-Frame-Options | SAMEORIGIN | DENY | DENY |
| X-Content-Type-Options | nosniff | nosniff | nosniff |
| Referrer-Policy | no-referrer | strict-origin-when-cross-origin | no-referrer |
| Autres | COOP, CORP same-origin | Permissions-Policy (caméra, micro coupés) | `X-Robots-Tag: noindex`, `Cache-Control: no-store` |

Amélioration prévue : CSP à nonces pour retirer `'unsafe-inline'` des scripts du site (Next.js injecte des scripts d'hydratation en ligne).

## Contrôles par domaine (§14.1)

| Domaine | Mesures |
|---|---|
| Authentification | mots de passe Argon2id ; OTP SMS haché avec poivre, 10 min, 5 essais ; jeton d'accès 15 min en mémoire ; jeton de rafraîchissement rotatif (cookie httpOnly `SameSite=Strict` limité à `/api/session` sur le web, trousseau Keychain/Keystore sur mobile) ; réutilisation d'un jeton déjà tourné → toutes les sessions du compte révoquées ; verrouillage du compte 15 min après des échecs répétés |
| MFA | TOTP obligatoire pour super_admin, admin, finance_agent ; secret chiffré AES-256-GCM ; code à usage unique ; session élevée tracée |
| Autorisation | rôles et permissions (docs/permissions.md), contrôle par ressource (propriétaire, organisation, agence) côté serveur à chaque requête |
| Entrées | validation stricte (liste blanche, champs inconnus refusés), Prisma (requêtes paramétrées), export CSV protégé contre l'injection de formules |
| Fichiers | URL présignées limitées en taille, type et empreinte ; type réel contrôlé (octets magiques) ; antivirus clamd ; documents d'identité dans un espace privé, liens courts, accès journalisé |
| Paiements | webhooks signés vérifiés sur le corps brut, idempotence, montants calculés par le serveur, séparation des tâches |
| Abus | limites de débit par IP et par route (connexion 10/min, refresh 60/min, OTP), anti-spam de la messagerie, masquage des coordonnées avant confirmation |
| Traçabilité | journal d'audit et journal d'administration **immuables** (triggers), justification obligatoire des décisions |
| Données personnelles | purge des pièces KYC à échéance, minimisation des journaux (pas de corps, jetons, codes) |
| Back-office | application et cookie distincts du site, non indexé, menus filtrés par permission ; restriction réseau recommandée |
| Mobile | jetons dans le stockage sécurisé, aucune clé de prestataire dans l'application, file hors ligne rejouée avec la même clé d'idempotence |

## Avant la mise en production

1. Audit externe (API, site, back-office, applications) et correction des constats critiques et élevés.
2. Secrets dans le gestionnaire de l'hébergeur ; rotation documentée (docs/maintenance.md).
3. Restriction d'accès réseau au back-office (VPN ou liste d'IP).
4. Analyse statique et des images en CI (CodeQL, Trivy) une fois le dépôt sur le compte définitif.
