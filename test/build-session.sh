#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
context=$(mktemp -d)
trap 'rm -rf -- "$context"' EXIT
mkdir "$context/bot"
cp .dockerignore "$context/"
mkdir "$context/runtime"
cp runtime/{*.mjs,package*.json,Dockerfile.whatsapp} "$context/runtime/"
cp bot/package{,-lock}.json "$context/bot/"
cp test/fixtures/baileys.mjs "$context/bot/"
docker build -f "$context/runtime/Dockerfile.whatsapp" -t zcloud-session-qa "$context"
