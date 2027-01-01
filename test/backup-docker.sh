#!/usr/bin/env bash
# Disposable stack. Real PostgreSQL, node CLI and Docker, synthetic API and bots.
set -Eeuo pipefail
(( EUID == 0 ))
umask 077
cd "$(dirname "$0")/.."
repo=$PWD
root=$(mktemp -d)
project="zcbackup$(openssl rand -hex 10)"
unset COMPOSE_PROJECT_NAME COMPOSE_FILE
cd "$root"
compose=(docker compose -f compose.yml)
cleanup() {
  if [[ -d signals ]]; then touch signals/done; fi
  if [[ -n ${worker:-} ]]; then wait "$worker" || true; fi
  for id in "${late:-}" "${idle:-}"; do
    if [[ -n "$id" ]]; then docker container rm --force "$id" >/dev/null; fi
  done
  if [[ -n ${volume:-} ]]; then docker volume rm "$volume" >/dev/null; fi
  if [[ -f compose.yml ]]; then "${compose[@]}" down --volumes --rmi local; fi
  cd "$repo"
  rm -rf -- "$root"
}
trap cleanup EXIT
touch .zcloud-install
printf 'COMPOSE_PROJECT_NAME=%s\nZCLOUD_SITE=:80\nZCLOUD_AUTH_ENCRYPTION_KEY=synthetic\n' "$project" > .env
cat > compose.yml <<'YAML'
services:
  agent:
    volumes: ["/var/run/docker.sock:/var/run/docker.sock", "./state:/state"]
    build:
      context: ./build
      dockerfile: engine/Dockerfile
    network_mode: none
    environment:
      ZCLOUD_STATE_DIR: /state
      ZCLOUD_AGENT_SOCKET: /tmp/agent.sock
  postgres:
    image: postgres:16-alpine
    network_mode: none
    environment:
      POSTGRES_DB: qa
      POSTGRES_USER: qa
      POSTGRES_HOST_AUTH_METHOD: trust
    healthcheck:
      test: ["CMD", "pg_isready", "-U", "qa", "-d", "qa", "-h", "127.0.0.1"]
      interval: 1s
      retries: 40
  api:
    image: node:24.24.0-alpine
    network_mode: none
    volumes: ["./signals:/signals"]
    command:
      - node
      - -e
      - |
        const fs = require('node:fs')
        process.on('SIGTERM', () => {
          fs.writeFileSync('/signals/stopping', '')
          const timer = setInterval(() => {
            if (fs.existsSync('/signals/done')) process.exit(0)
          }, 50)
          setTimeout(() => process.exit(1), 15000)
        })
        fs.writeFileSync('/signals/ready', '')
        setInterval(() => {}, 1000)
YAML
mkdir -p build/engine signals
cp "$repo"/engine/{Dockerfile,*.mjs,start-agent.sh} build/engine/
"${compose[@]}" up -d --wait --build
agent() { "${compose[@]}" exec -T agent node --disable-warning=ExperimentalWarning engine/cli.mjs "$@"; }
sql() { "${compose[@]}" exec -T postgres psql -v ON_ERROR_STOP=1 -U qa -At "$@"; }
agent node bootstrap >/dev/null
scope=$(agent node scope)
[[ "$scope" =~ ^[0-9a-f]{32}$ ]]
sql -c "CREATE TABLE marker (id int); INSERT INTO marker VALUES (42);"
label="io.zcloud.node=$scope"
volume=$(docker volume create --label "$label" "zc-$scope-late-session")
idle=$(docker create --network none --label "$label" node:24.24.0-alpine sleep 60)
late=$(docker create --network none --label "$label" -v "$volume:/data" node:24.24.0-alpine node -e '
  const fs = require("node:fs")
  process.on("SIGTERM", () => {
    if (fs.existsSync("/data/fail")) process.exit(1)
    fs.writeFileSync("/data/saved", "flushed")
    process.exit(0)
  })
  fs.writeFileSync("/data/ready", "")
  setInterval(() => {}, 1000)')
wait_file() {
  for _ in {1..100}; do
    if [[ -e "$1" ]]; then return; fi
    sleep .1
  done
  return 1
}
wait_file signals/ready
age-keygen -o identity 2>/dev/null
(
  wait_file signals/stopping
  docker start "$late" >/dev/null
  docker exec "$late" sh -c 'for i in $(seq 1 50); do test ! -f /data/ready || exit 0; sleep .1; done; exit 1'
  touch signals/done
) &
worker=$!
bash "$repo/backup.sh" "$root/out" "$(age-keygen -y identity)" "$root"
wait "$worker"
worker=''
test "$(docker inspect -f '{{.State.Running}}' "$late")" = true
test "$(docker inspect -f '{{.State.Running}}' "$idle")" = false
test -n "$("${compose[@]}" ps --status running -q api)"
mkdir restored
age -d -i identity out/*.tar.age | tar -xf - -C restored
(cd restored && sha256sum -c SHA256SUMS >/dev/null && test -f COMPLETE)
cmp .env restored/.env
test "$(tar -xOf "restored/volumes/$volume.tar.gz" ./saved)" = flushed
sql -c 'CREATE DATABASE recovered'
"${compose[@]}" exec -T postgres pg_restore --exit-on-error -U qa -d recovered < restored/postgres.dump
test "$(sql -d recovered -c 'SELECT id FROM marker')" = 42
python3 - "$scope" <<'PY'
import sqlite3, sys
db = sqlite3.connect("file:restored/node.sqlite?mode=ro", uri=True)
assert db.execute("pragma integrity_check").fetchone() == ("ok",)
assert db.execute("select scope from node").fetchone() == (sys.argv[1],)
PY
echo 'PASS: backup during API shutdown, volume flush, service states, SQLite and PostgreSQL restore'
# The container stops but cannot flush its last update. Never publish this archive.
docker exec "$late" sh -c 'touch /data/fail; rm /data/saved'
if bash "$repo/backup.sh" "$root/failed" "$(age-keygen -y identity)" "$root" 2>"$root/failure.log"; then
  echo "FAIL: backup accepted an unclean bot shutdown" >&2
  exit 1
fi
grep -q 'Bot tidak berhenti dengan bersih' "$root/failure.log"
test -z "$(ls -A "$root/failed")"
test "$(docker inspect -f '{{.State.Running}}' "$late")" = true
test "$(docker inspect -f '{{.State.Running}}' "$idle")" = false
test -n "$("${compose[@]}" ps --status running -q api)"
test "$(agent node scope)" = "$scope"
echo 'PASS: unclean bot shutdown rejected, no archive, services restored'
