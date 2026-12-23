# FasoRent

Place de marché de location multisectorielle au Burkina Faso (cahier des charges FASORENT-SPEC-001, V1.0).

État : lots 1 à 7 livrés côté API (**Fondations**, **Catalogue**, **Location**, **Finances**, **Confiance**, **Espace pro et administration** ; notes [`lot1`](docs/lot1.md), [`lot2`](docs/lot2.md), [`lot3`](docs/lot3.md), [`lot4`](docs/lot4.md), [`lot5`](docs/lot5.md), [`lot6-7`](docs/lot6-7.md)). Paiements sur prestataire simulé en attendant A-13. Points à faire valider : [`docs/validations-externes.md`](docs/validations-externes.md).

## Structure

```
apps/api/          API NestJS (/api/v1), schéma Prisma, migrations, tests
packages/types/    codes d'erreur, rôles et permissions partagés
packages/config/   TypeScript, ESLint
infra/             docker-compose (développement), Dockerfile de l'API
docs/              matrice de traçabilité, prestataires, plan, ADR, notes de lot
```

## Démarrer en local

Prérequis : Node 22, pnpm 10 (`corepack enable`), Docker.

```bash
pnpm install
docker compose -f infra/docker-compose.yml up -d      # PostgreSQL 16 + PostGIS, Redis
cp apps/api/.env.example apps/api/.env                 # puis renseigner les secrets (voir le fichier)
cd apps/api
pnpm db:migrate && pnpm build && pnpm db:seed
pnpm dev                                               # http://localhost:3000/api/docs
```

En développement, les SMS (codes de vérification) s'affichent dans la console de l'API, les médias sont stockés dans `apps/api/var/uploads` et l'antivirus est désactivé. Ces trois réglages sont refusés en staging et en production : prestataire SMS, stockage S3 et clamd y sont obligatoires.

Le seed crée le catalogue initial (§3.1) s'il manque ; ensuite, les catégories se gèrent par `/admin/categories`. Pour publier, un compte doit avoir une identité vérifiée (`POST /admin/verifications` par un modérateur).

Premier super administrateur, après son inscription par l'API :

```bash
pnpm admin:grant-role -- +22670000000 super_admin "Amorçage de la plateforme, décision du 8 janvier 2027"
```

Il devra activer son second facteur (`POST /auth/mfa/setup` puis `/auth/mfa/enable`) pour exercer le rôle.

## Tests

```bash
createdb fasorent_test   # ou via docker compose
DATABASE_URL=postgresql://fasorent:fasorent@localhost:5432/fasorent_test pnpm --filter @fasorent/api db:migrate
DATABASE_URL=postgresql://fasorent:fasorent@localhost:5432/fasorent_test pnpm test
```

- `test:unit` : tests unitaires ;
- `test:e2e` : parcours HTTP complets sur une vraie base (REC-001 à REC-021) ;
- `test:db` : garanties portées par PostgreSQL (double réservation, grand livre, commissions).

## Documents

- [Validations externes attendues (juriste, fiscal, commanditaire, prestataires)](docs/validations-externes.md)
- [Matrice de traçabilité](docs/tracabilite.md) · [Comparatif des prestataires](docs/prestataires.md) · [Plan, risques et budget](docs/plan.md)
- Décisions d'architecture : [`docs/adr`](docs/adr)
