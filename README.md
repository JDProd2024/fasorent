# FasoRent

Place de marché de location multisectorielle au Burkina Faso (cahier des charges FASORENT-SPEC-001, V1.0).

État : **lots 1 à 9 livrés** : API, site web, back-office, application mobile Android/iOS, sauvegardes, mesures de performance, rapport de sécurité et documentation. Matrice : 55 exigences testées, 3 bloquées par des décisions ou comptes externes (A-13 paiements, builds signés des stores, audit de sécurité externe). Paiements sur prestataire simulé en attendant A-13. Ce qui attend un juriste, un fiscaliste, le commanditaire ou un prestataire : [`docs/validations-externes.md`](docs/validations-externes.md).

Notes de lot : [`lot1`](docs/lot1.md) · [`lot2`](docs/lot2.md) · [`lot3`](docs/lot3.md) · [`lot4`](docs/lot4.md) · [`lot5`](docs/lot5.md) · [`lot6-7`](docs/lot6-7.md) · [`lot8-9`](docs/lot8-9.md)

## Structure

```
apps/api/              API NestJS (/api/v1), schéma Prisma, migrations, tests
apps/web/              site public et espace utilisateur (Next.js), tests Playwright
apps/admin/            back-office (Next.js, application distincte), tests Playwright
apps/mobile/           application Android et iOS (Expo, React Native)
packages/api-client/   client typé généré depuis le contrat OpenAPI, file hors ligne, formats
packages/ui/           composants et styles partagés (web, back-office)
packages/types/        codes d'erreur, rôles et permissions partagés
infra/                 Dockerfiles (api, web/admin, sauvegarde), docker-compose, sauvegarde, perf
docs/                  documentation, matrice de traçabilité, ADR, notes de lot
```

## Démarrer

Voir [`docs/installation.md`](docs/installation.md). En bref :

```bash
corepack enable && pnpm install
docker compose -f infra/docker-compose.yml up -d
cp apps/api/.env.example apps/api/.env      # renseigner les secrets
pnpm --filter @fasorent/types build
cd apps/api && pnpm db:generate && pnpm db:migrate && pnpm build && pnpm db:demo && cd ../..
pnpm turbo run build
```

API http://localhost:3000/api/docs · site http://localhost:3001 · back-office http://localhost:3002. Comptes de démonstration : `docs/installation.md`.

## Tests

```bash
pnpm turbo run lint typecheck test            # unitaires, e2e API sur vraie base, garanties PostgreSQL
cd apps/web && pnpm exec playwright test       # site, mobile et ordinateur
cd apps/admin && pnpm exec playwright test     # back-office
cd apps/mobile && pnpm export                  # bundles Android et iOS
```

La CI (`.github/workflows/ci.yml`) lance tout cela, vérifie que le client typé suit le contrat de l'API, audite les dépendances et construit les images Docker.

## Documents

| Pour | Document |
|---|---|
| Installer, déployer, exploiter | [installation](docs/installation.md) · [déploiement](docs/deploiement.md) · [maintenance et sauvegardes](docs/maintenance.md) |
| Utiliser | [guide utilisateur](docs/guide-utilisateur.md) · [guide du back-office](docs/guide-admin.md) |
| Comprendre | [intégrations](docs/integrations.md) · [permissions](docs/permissions.md) · [flux financiers](docs/flux-financiers.md) · [ADR](docs/adr) |
| Recetter | [matrice de traçabilité](docs/tracabilite.md) · [sécurité](docs/securite.md) · [performance](docs/performance.md) · [dépendances et licences](docs/dependances.md) |
| Décider | [validations externes](docs/validations-externes.md) · [prestataires](docs/prestataires.md) · [plan, risques, budget](docs/plan.md) |
