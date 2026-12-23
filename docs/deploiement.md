# Déploiement

## Architecture cible

```
            Internet (TLS, CDN)
   ┌──────────────┬──────────────┬─────────────────┐
   fasorent.bf    admin.…        api.fasorent.bf    médias (CDN → bucket S3/R2)
   web (Next)     admin (Next)   API NestJS ×N ──── PostgreSQL 16 + PostGIS (managé, WAL, PITR)
        └── /api/v1 ──┘              │
                                     └── clamd (antivirus), prestataires (paiement, SMS, push, KYC)

Les verrous (réservations, versements) et la boîte d'envoi des événements sont tenus par PostgreSQL :
pas de Redis nécessaire en production (le conteneur Redis du docker-compose de développement est
réservé à une future file de tâches).
```

Trois images, une par service, construites en CI (`.github/workflows/ci.yml`, job « Images Docker ») :

| Image | Fichier | Port | Notes |
|---|---|---|---|
| fasorent-api | `infra/api.Dockerfile` | 3000 | sans état ; plusieurs instances derrière le répartiteur |
| fasorent-web | `infra/next.Dockerfile` `APP=web` | 3000 | `API_ORIGIN` fixé à la construction |
| fasorent-admin | `infra/next.Dockerfile` `APP=admin` | 3000 | accès restreint (IP, VPN) recommandé ; jamais indexé |
| fasorent-backup | `infra/backup.Dockerfile` | — | tâche planifiée, voir maintenance.md |

## Environnements (§15.2)

Local, staging, production : bases, secrets, comptes de prestataires et clés distincts. L'API **refuse de démarrer** quand `NODE_ENV` vaut `staging` ou `production` avec un adaptateur simulé (paiement sandbox, SMS/push/e-mail en console, stockage local) ou un secret manquant (validation `src/config/env.ts`).

### Variables de l'API en production

| Variable | Rôle |
|---|---|
| `NODE_ENV=production` (ou `staging`) | mode ; active les contrôles de configuration |
| `DATABASE_URL` | PostgreSQL (TLS) |
| `JWT_ACCESS_SECRET`, `OTP_PEPPER`, `MFA_ENCRYPTION_KEY` | secrets, gestionnaire de secrets de l'hébergeur, rotation : maintenance.md |
| `CORS_ORIGINS` | https://fasorent.bf,https://admin.fasorent.bf |
| `PUBLIC_API_URL` | https://api.fasorent.bf |
| `STORAGE_DRIVER=s3`, `S3_BUCKET`, `S3_REGION`, `S3_ENDPOINT`, `S3_ACCESS_KEY_ID`, `S3_SECRET_ACCESS_KEY`, `MEDIA_PUBLIC_BASE_URL` | médias |
| `MEDIA_SCANNER=clamav`, `CLAMAV_HOST`, `CLAMAV_PORT` | antivirus des fichiers envoyés |
| `TRUST_PROXY` | derrière un répartiteur : adresse IP réelle pour les limites de débit |
| `PAYMENT_PROVIDER` + clés et secret de webhook | paiement (A-13) |
| `SMS_PROVIDER` + clés | SMS |
| `PUSH_PROVIDER=expo`, `EXPO_ACCESS_TOKEN` | push (FCM/APNs via Expo) |
| `EMAIL_PROVIDER` + clés | e-mail |
| `JOBS_ENABLED=true` sur **une** instance | tâches périodiques (notifications, avis, purges KYC, abonnements) |

## Mise en production d'une version

1. CI verte sur `main` (lint, typage, tests, Playwright, bundles mobiles, audit, images).
2. Sauvegarde à la demande : `backup.sh` (maintenance.md).
3. Migrations, **avant** de basculer le trafic : `pnpm --filter @fasorent/api db:migrate` (migrations additives ; une suppression de colonne se fait en deux versions).
4. Déploiement progressif de l'API, puis web et admin.
5. Vérifications : `GET /api/v1/health` (API et base), recherche, connexion, devis ; tableau de bord du back-office (« Grand livre équilibré »).

## Retour arrière

- Application : redéployer l'image précédente (étiquetée par commit).
- Base : les migrations étant additives, l'ancienne version tourne sur le nouveau schéma. Restauration (perte de données depuis la sauvegarde) seulement en dernier recours : `restore.sh` vers une nouvelle base, contrôle, puis bascule de `DATABASE_URL`.

## Applications mobiles

Comptes requis (registre des validations, §5) : Expo/EAS, Google Play Console, Apple Developer.

```bash
cd apps/mobile
npx eas init                       # écrit extra.eas.projectId dans app.json (active aussi le push)
npx eas build --platform android --profile production   # .aab signé
npx eas build --platform ios --profile production       # .ipa signé
npx eas submit --platform android|ios
```

`extra.apiUrl` (app.json) pointe l'API de production ; `EXPO_PUBLIC_API_URL` la remplace pour un build de staging. La CI vérifie que le code se compile pour les deux plateformes (`expo export`, bundles Hermes).
