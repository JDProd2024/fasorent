# Images de production du site (web) et du back-office (admin), sorties « standalone » de Next.js.
# Contexte : racine du monorepo.
#   docker build -f infra/next.Dockerfile --build-arg APP=web   --build-arg API_ORIGIN=http://api:3000 -t fasorent-web .
#   docker build -f infra/next.Dockerfile --build-arg APP=admin --build-arg API_ORIGIN=http://api:3000 -t fasorent-admin .
# API_ORIGIN est figée à la construction (réécriture /api/v1 et politique CSP des images).
ARG APP=web

FROM node:22-bookworm-slim AS build
ARG APP
ARG API_ORIGIN=http://api:3000
ENV NEXT_TELEMETRY_DISABLED=1 API_ORIGIN=${API_ORIGIN}
RUN corepack enable
WORKDIR /repo
COPY pnpm-lock.yaml pnpm-workspace.yaml package.json .npmrc ./
COPY packages/config/package.json packages/config/
COPY packages/types/package.json packages/types/
COPY packages/api-client/package.json packages/api-client/
COPY packages/ui/package.json packages/ui/
COPY apps/${APP}/package.json apps/${APP}/
RUN pnpm install --frozen-lockfile --filter "@fasorent/${APP}..."
COPY packages packages
COPY apps/${APP} apps/${APP}
RUN pnpm --filter @fasorent/types build \
 && pnpm --filter @fasorent/api-client build \
 && pnpm --filter "@fasorent/${APP}" exec next build

FROM node:22-bookworm-slim
ARG APP
ENV NODE_ENV=production NEXT_TELEMETRY_DISABLED=1 HOSTNAME=0.0.0.0 PORT=3000
WORKDIR /app
COPY --from=build --chown=node:node /repo/apps/${APP}/.next/standalone ./
COPY --from=build --chown=node:node /repo/apps/${APP}/.next/static ./apps/${APP}/.next/static
RUN ln -s /app/apps/${APP}/server.js /app/server.js
USER node
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=5s CMD node -e "fetch('http://127.0.0.1:3000/').then(r=>process.exit(r.status<500?0:1)).catch(()=>process.exit(1))"
CMD ["node", "server.js"]
