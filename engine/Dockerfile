FROM docker:28.5.2-cli AS docker-cli
FROM node:24.13.0-alpine
COPY --from=docker-cli /usr/local/bin/docker /usr/local/bin/docker
WORKDIR /app
COPY engine/*.mjs ./engine/
COPY engine/start-agent.sh ./engine/
CMD ["sh", "engine/start-agent.sh"]
