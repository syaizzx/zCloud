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
USER node
ENV API_PORT=4000
EXPOSE 4000
CMD ["node", "apps/api/dist/server.js"]
