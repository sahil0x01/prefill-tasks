# Build context: the repository root.
FROM node:24-slim AS build
RUN corepack enable
WORKDIR /src
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
# --frozen-lockfile checks every workspace project, so all manifests are needed.
COPY apps/tasks-web/package.json apps/tasks-web/
COPY apps/landing-web/package.json apps/landing-web/
RUN pnpm install --frozen-lockfile --filter @prefill/tasks-web
COPY apps/tasks-web apps/tasks-web
# Browser error reporting: the Bugsink project's DSN, baked in at build time (empty = off).
ARG VITE_SENTRY_DSN=""
ARG VITE_SENTRY_ENVIRONMENT="production"
RUN pnpm --filter @prefill/tasks-web build

FROM caddy:2-alpine
COPY deploy/app.Caddyfile /etc/caddy/Caddyfile
COPY --from=build /src/apps/tasks-web/dist /srv
