# Installation (poste de développement)

## Prérequis

| Outil | Version |
|---|---|
| Node.js | 22 (`engine-strict`) |
| pnpm | 10.28 (`corepack enable`) |
| Docker + Compose | pour PostgreSQL 16 + PostGIS et Redis |
| Android Studio / Xcode | seulement pour lancer l'application mobile sur émulateur |

## Mise en route

```bash
git clone https://github.com/JDProd2024/fasorent.git && cd fasorent
corepack enable && pnpm install
docker compose -f infra/docker-compose.yml up -d          # PostgreSQL + PostGIS, Redis
cp apps/api/.env.example apps/api/.env                     # puis renseigner les secrets :
#   JWT_ACCESS_SECRET, OTP_PEPPER : 48 caractères aléatoires chacun (openssl rand -base64 36)
#   MFA_ENCRYPTION_KEY : 32 octets en base64 (openssl rand -base64 32)
pnpm --filter @fasorent/types build
cd apps/api
pnpm db:generate && pnpm db:migrate        # schéma, contraintes, triggers ; le seed (rôles, catalogue) suit
pnpm build && pnpm db:demo                  # données de démonstration (refusées en production)
cd ../..
pnpm turbo run build
```

## Lancer

| Application | Commande | Adresse |
|---|---|---|
| API | `pnpm --filter @fasorent/api start:dev` | http://localhost:3000/api/v1 · documentation : /api/docs |
| Site | `pnpm --filter @fasorent/web dev` | http://localhost:3001 |
| Back-office | `pnpm --filter @fasorent/admin dev` | http://localhost:3002 |
| Mobile | `cd apps/mobile && EXPO_PUBLIC_API_URL=http://<ip-du-poste>:3000 pnpm start` | Expo Go ou émulateur |

Comptes de démonstration (mot de passe `demo-fasorent-2027`) : propriétaire +22670000001, locataire +22670000002, professionnel +22670000003, analyste +22670000004, modérateur +22670000005. Les codes SMS s'affichent dans le terminal de l'API (`SMS_PROVIDER=console`). Un compte d'équipe neuf : `node apps/api/dist/scripts/demo-seed.js --staff=finance_agent`.

## Tests

```bash
pnpm turbo run lint typecheck test                         # unitaires, e2e API (base fasorent_test), contraintes
cd apps/web && pnpm exec playwright test                    # parcours du site, mobile et ordinateur
cd apps/admin && pnpm exec playwright test                  # back-office
cd apps/mobile && pnpm export                               # bundles Android et iOS
node infra/perf/load.mjs                                    # charge (API lancée avec NODE_ENV=test)
```

Les tests e2e de l'API utilisent `DATABASE_URL=postgresql://fasorent:fasorent@localhost:5432/fasorent_test?schema=public`. Après une modification de l'API : `pnpm --filter @fasorent/api openapi ../../packages/api-client/openapi.json && pnpm --filter @fasorent/api-client generate` ; l'intégration continue refuse un client en retard sur le contrat.
