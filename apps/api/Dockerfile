FROM node:24.24.0-alpine AS base
WORKDIR /app
RUN apk add --no-cache openssl && corepack enable
COPY pnpm-workspace.yaml pnpm-lock.yaml package.json tsconfig.base.json ./
COPY packages/database/package.json ./packages/database/
COPY apps/api/package.json ./apps/api/

FROM base AS build
RUN pnpm install --frozen-lockfile --ignore-scripts --filter @zcloud/api...
COPY packages/database/ ./packages/database/
COPY apps/api/ ./apps/api/
RUN pnpm --filter @zcloud/database db:generate && pnpm --filter @zcloud/database build && pnpm --filter @zcloud/api build

FROM base AS production
RUN pnpm install --prod --frozen-lockfile --ignore-scripts --filter @zcloud/api...
COPY packages/database/prisma ./packages/database/prisma
RUN pnpm --filter @zcloud/database db:generate

FROM node:24.24.0-alpine
WORKDIR /app
RUN apk upgrade --no-cache && apk add --no-cache openssl \
    && rm -rf /usr/local/lib/node_modules/npm /usr/local/bin/npm /usr/local/bin/npx
COPY --from=production /app/ ./
COPY --from=build /app/packages/database/dist ./packages/database/dist
COPY --from=build /app/apps/api/dist ./apps/api/dist
COPY apps/api/deploy-db.sh ./apps/api/
# Installer sources may come from a checkout made with umask 077.
RUN chmod 0644 package.json apps/api/package.json packages/database/package.json apps/api/deploy-db.sh \
    && chmod -R a+rX packages/database/prisma
USER node
ENV API_PORT=4000
EXPOSE 4000
CMD ["node", "apps/api/dist/server.js"]
