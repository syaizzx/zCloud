#!/bin/sh
# Only used by the installer and QA in the API image.
set -eu
case ${1:-} in
  ''|--seed) ;;
  *) exit 2 ;;
esac
cd /app/packages/database
node_modules/.bin/prisma migrate deploy
if [ "${1:-}" = --seed ]; then
  node prisma/seed.ts
fi
