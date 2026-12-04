# Apparition web app: Next.js standalone build of apps/web (npm workspaces monorepo).
# Build:  docker build -t apparition-web .
# Run:    docker run -p 3000:3000 apparition-web

FROM node:24-bookworm-slim AS build
WORKDIR /repo
ENV NEXT_TELEMETRY_DISABLED=1
# Install from the lockfile first so the dependency layer is cached between builds.
COPY . .
RUN npm ci --no-audit --no-fund
RUN cd apps/web && npx tsc -p tsconfig.core.json && cd ../.. && npm run build --workspace apps/web

FROM node:24-bookworm-slim AS run
WORKDIR /app
ENV NODE_ENV=production NEXT_TELEMETRY_DISABLED=1 PORT=3000 HOSTNAME=0.0.0.0 APPARITION_ROOT=/app
# The standalone output keeps the monorepo layout: apps/web/server.js plus the traced
# content/, census/data/ and packages/core files it reads at runtime.
COPY --from=build --chown=node:node /repo/apps/web/.next/standalone ./
COPY --from=build --chown=node:node /repo/apps/web/.next/static ./apps/web/.next/static
COPY --from=build --chown=node:node /repo/apps/web/public ./apps/web/public
# Writable response cache (the app falls back to memory if this is not writable).
RUN mkdir -p /app/.cache && chown node:node /app/.cache
USER node
EXPOSE 3000
CMD ["node", "apps/web/server.js"]
