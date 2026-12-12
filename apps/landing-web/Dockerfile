# Build context: the repository root.
FROM node:24-slim AS build
RUN corepack enable
WORKDIR /src
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
# --frozen-lockfile checks every workspace project, so all manifests are needed.
COPY apps/landing-web/package.json apps/landing-web/
COPY apps/tasks-web/package.json apps/tasks-web/
RUN pnpm install --frozen-lockfile --filter @prefill/landing-web
COPY apps/landing-web apps/landing-web
RUN pnpm --filter @prefill/landing-web build

FROM caddy:2-alpine
COPY deploy/web.Caddyfile /etc/caddy/Caddyfile
COPY --from=build /src/apps/landing-web/dist /srv
