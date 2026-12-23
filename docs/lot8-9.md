# Lots 8 et 9 · Clients et mise en production

## Lot 8 · Clients

| Livrable | Contenu | Preuve |
|---|---|---|
| Client typé partagé | `packages/api-client` généré depuis le contrat OpenAPI ; renouvellement de session, erreurs typées, clés d'idempotence, file hors ligne, formats (F CFA, fuseau Africa/Ouagadougou) | 5 tests ; la CI refuse un client en retard sur l'API |
| Site web | pages publiques (accueil, recherche, annonce, profil, FAQ, textes légaux en projet), inscription OTP, espace locataire et propriétaire (réservations, paiement, contrat, avis, annonces avec photos, favoris, messages, revenus, vérification d'identité), espace pro (import/export CSV, rapport PDF, statistiques) ; session : jeton en mémoire + cookie httpOnly | Playwright, 22 tests (mobile Pixel 7 et ordinateur) |
| Back-office | application distincte, MFA imposée aux rôles sensibles (enrôlement guidé), tableau de bord lu au grand livre, modération, signalements, vérifications (consultation journalisée), litiges, versements, journal ; menus filtrés par permission ; décisions motivées | Playwright, 5 tests |
| Application mobile | Expo SDK 58 : recherche, annonce, devis, réservation, paiement, réservations, messages ; jetons dans le trousseau ; lecture hors ligne (cache) et envoi différé (file rejouée sans doublon) ; push | bundles Hermes Android et iOS en CI |
| Push | adaptateur `PUSH_PROVIDER=expo` (relais FCM/APNs), retrait des appareils morts ; enregistrement depuis l'application | 2 tests unitaires |
| API | profils publics, paramètres de recherche dans le contrat, données de démonstration, comptes d'équipe de test, réinitialisation du second facteur (super administrateur, justifiée) | e2e access (27 tests) |

## Lot 9 · Production

| Livrable | Résultat |
|---|---|
| Sécurité | `docs/securite.md` : aucune vulnérabilité critique ; CSP, HSTS, X-Frame-Options sur les trois applications (testé) ; exception documentée pour l'outillage Expo |
| Performance | `docs/performance.md` : LCP 0,61–0,79 s (objectif 2,5 s) ; P95 ≤ 332 ms à 50 clients (objectif 500 ms) ; accessibilité Lighthouse 100 sur les pages publiques |
| Sauvegarde | `infra/backup` : sauvegarde chiffrée (age), restauration démontrée et contrôlée, archive altérée refusée |
| Déploiement | images api, web, admin, backup (CI) ; procédure, variables, retour arrière : `docs/deploiement.md` |
| Documentation | installation, déploiement, maintenance, guides, intégrations, permissions et licences (générées par script), flux financiers |

## Finitions

| Livrable | Preuve |
|---|---|
| Fiche de litige et décision dans le back-office | Playwright admin (7 tests) |
| Écrans Commissions (règles versionnées) et Comptes (suspension, rôles, second facteur) | Playwright admin |
| Dérivés WebP 400/1200 px des photos publiques, métadonnées retirées | test unitaire, e2e catalogue |

## Reste à faire

| Point | Dépend de |
|---|---|
| Builds signés Android/iOS et publication (REC-023, REC-024) | comptes Expo/EAS, Google Play, Apple (registre §5) |
| Audit de sécurité externe (REC-026) | prestataire d'audit |
| Paiements réels (EX-35) | décision A-13 et contrat prestataire |
| CSP à nonces sur le site | amélioration technique |
| Mesures sur l'infrastructure et les téléphones de référence | hébergeur, recette du commanditaire |
| Écrans de catégories, pays et devises dans le back-office (aujourd'hui par l'API) | priorités du commanditaire |
