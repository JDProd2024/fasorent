# Image de production de l'API FasoRent (contexte : racine du monorepo).
# docker build -f infra/api.Dockerfile -t fasorent-api .
FROM node:22-bookworm-slim AS build
RUN corepack enable
WORKDIR /repo
COPY pnpm-lock.yaml pnpm-workspace.yaml package.json .npmrc ./
COPY packages/config/package.json packages/config/
COPY packages/types/package.json packages/types/
COPY apps/api/package.json apps/api/
RUN pnpm install --frozen-lockfile
COPY packages packages
COPY apps/api apps/api
RUN pnpm --filter @fasorent/types build \
 && pnpm --filter @fasorent/api db:generate \
 && pnpm --filter @fasorent/api build \
 && pnpm --filter @fasorent/api deploy --prod --legacy /out \
 && cp -r apps/api/dist apps/api/prisma /out/ \
 && cd /out && node_modules/.bin/prisma generate

FROM node:22-bookworm-slim
RUN apt-get update && apt-get install -y --no-install-recommends openssl ca-certificates && rm -rf /var/lib/apt/lists/*
ENV NODE_ENV=production
WORKDIR /app
COPY --from=build --chown=node:node /out ./
USER node
EXPOSE 3000
# Les migrations sont lancées par l'étape de déploiement (pnpm db:migrate), pas au démarrage du conteneur.
CMD ["node", "dist/main.js"]
