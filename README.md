# FasoRent

Place de marché de location multisectorielle au Burkina Faso (cahier des charges FASORENT-SPEC-001, V1.0).

État : **lot 1 · Fondations** livré (voir [`docs/lot1.md`](docs/lot1.md)).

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

En développement, les SMS (codes de vérification) s'affichent dans la console de l'API.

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
- `test:e2e` : parcours HTTP complets sur une vraie base (REC-001, REC-002) ;
- `test:db` : garanties portées par PostgreSQL (double réservation, grand livre, commissions).

## Documents

- [Matrice de traçabilité](docs/tracabilite.md) · [Comparatif des prestataires](docs/prestataires.md) · [Plan, risques et budget](docs/plan.md)
- Décisions d'architecture : [`docs/adr`](docs/adr)
