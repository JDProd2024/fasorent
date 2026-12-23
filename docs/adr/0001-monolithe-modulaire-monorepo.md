# ADR 0001 — Monolithe modulaire NestJS dans un monorepo pnpm/Turborepo

- Statut : accepté (lot 1, 23 décembre 2026)
- Références : §11.1, §11.4 ; doc « Ambiguïtés et architecture », partie 2

## Contexte

FasoRent doit livrer une API, un site web, un back-office et deux applications mobiles avec une équipe d'environ 6,5 ETP. Les règles métier (prix, disponibilité, commissions, grand livre) doivent exister à un seul endroit.

## Décision

- Une seule API NestJS (`apps/api`), découpée en modules par domaine, déployée en deux processus : API et worker (le worker arrive au lot 3).
- Un monorepo pnpm + Turborepo. Les clients (`apps/web`, `apps/admin`, `apps/mobile`) n'embarquent aucune règle métier : ils consomment un client généré depuis l'OpenAPI.
- `packages/types` porte ce que l'API et les clients doivent partager à l'identique : codes d'erreur, rôles, permissions, capacités d'organisation.
- Un domaine n'accède pas aux tables d'un autre ; il passe par son service ou par un événement (outbox transactionnel, `outbox_events`).

## Conséquences

- Un seul déploiement à exploiter au lancement ; découpage en services possible plus tard le long des frontières de modules.
- Le contrat d'API est vérifié en CI (export OpenAPI) ; une rupture se voit avant la fusion.
