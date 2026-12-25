FROM node:22.14.0-alpine AS build
WORKDIR /app
RUN corepack enable
COPY pnpm-workspace.yaml package.json tsconfig.base.json ./
COPY apps/web/package.json ./apps/web/
RUN pnpm install --no-frozen-lockfile --filter @zcloud/web...
COPY apps/web/ ./apps/web/
RUN pnpm --filter @zcloud/web build

FROM node:22.14.0-alpine
WORKDIR /app
ENV NODE_ENV=production
ENV PORT=3000
COPY --from=build /app/apps/web/.next/standalone ./
COPY --from=build /app/apps/web/.next/static ./apps/web/.next/static
USER node
EXPOSE 3000
CMD ["node", "apps/web/server.js"]
