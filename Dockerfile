FROM node:24.13.0-alpine
WORKDIR /app
RUN apk add --no-cache openssl
COPY package.json ./
RUN npm install --no-audit --no-fund
COPY prisma/ ./prisma/
RUN npx prisma generate
COPY server.mjs ./
COPY lib/ ./lib/
COPY web/ ./web/
RUN chmod 0755 lib web prisma && chmod 0644 server.mjs lib/* web/* prisma/*
USER node
ENV PORT=3000
EXPOSE 3000
CMD ["node", "server.mjs"]
