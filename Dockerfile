FROM node:24.13.0-alpine
WORKDIR /app
COPY server.mjs ./
COPY web/index.html ./web/
USER node
ENV PORT=3000
EXPOSE 3000
CMD ["node", "server.mjs"]
