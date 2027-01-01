FROM docker:29.10.2-cli AS docker-cli
FROM node:24.24.0-alpine
RUN apk upgrade --no-cache && rm -rf /usr/local/lib/node_modules/npm /usr/local/bin/npm /usr/local/bin/npx
COPY --from=docker-cli /usr/local/bin/docker /usr/local/bin/docker
WORKDIR /app
COPY engine/*.mjs ./engine/
COPY engine/start-agent.sh ./engine/
CMD ["sh", "engine/start-agent.sh"]
