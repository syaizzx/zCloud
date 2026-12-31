FROM node:24.13.0-alpine
WORKDIR /app
ENV COREPACK_HOME=/opt/corepack
RUN apk add --no-cache openssl && corepack enable
COPY pnpm-workspace.yaml pnpm-lock.yaml package.json tsconfig.base.json ./
COPY packages/database/package.json ./packages/database/
COPY apps/api/package.json ./apps/api/
RUN pnpm install --frozen-lockfile --ignore-scripts --filter @zcloud/api...
COPY packages/database/ ./packages/database/
COPY apps/api/ ./apps/api/
RUN pnpm --filter @zcloud/database db:generate && pnpm --filter @zcloud/database build && pnpm --filter @zcloud/api build
# A checkout made with umask 077 can leave COPY sources readable only by root.
# The installer runs pnpm, Prisma migrations and the seed as the node user.
RUN chmod 0644 package.json pnpm-workspace.yaml pnpm-lock.yaml tsconfig.base.json \
    apps/api/package.json apps/api/tsconfig.json packages/database/package.json packages/database/tsconfig.json \
    && chmod -R a+rX packages/database/prisma
USER node
ENV API_PORT=4000
EXPOSE 4000
CMD ["node", "apps/api/dist/server.js"]
