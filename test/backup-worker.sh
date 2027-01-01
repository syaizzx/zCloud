#!/usr/bin/env bash
# Disposable host only. Real API worker and agent, synthetic WhatsApp and payment gateway.
set -Eeuo pipefail
(( EUID == 0 ))
umask 077
cd "$(dirname "$0")/.."
drill=false
if [[ ${1:-} == --save-drill ]]; then
  [[ $# == 2 && $2 == /* && ! -e $2 && ! -L $2 ]] || exit 1
  [[ $(realpath -m -- "$2") != "$PWD/"* ]] || { echo "Simpan fixture di luar repository." >&2; exit 1; }
  drill=true
fi
repo=$PWD
performance=false
if [[ ${1:-} == --performance || ${1:-} == --soak ]]; then
  performance=true
  export TMPDIR=/var/tmp
  (cd "$TMPDIR" && python3 -IB "$repo/test/performance.py" --preflight)
fi
project="zcworker$(openssl rand -hex 10)"
root=$(mktemp -d)
recovery=$(mktemp -d)
unset COMPOSE_PROJECT_NAME COMPOSE_FILE
cd "$root"
compose=(docker compose -f compose.yml)
scope=''
cleanup() {
  set +e
  if [[ -f compose.yml ]]; then "${compose[@]}" down --volumes --rmi local; fi
  if [[ $scope =~ ^[a-f0-9]{32}$ ]]; then
    # Only resources of the freshly bootstrapped QA node.
    label="label=io.zcloud.node=$scope"
    docker ps -aq --filter "$label" | xargs -r docker container rm --force
    docker network ls -q --filter "$label" | xargs -r docker network rm
    docker volume ls -q --filter "$label" | xargs -r docker volume rm
  fi
  docker image rm "$project:runtime" >/dev/null 2>&1
  cd "$repo"
  rm -rf -- "$root" "$recovery"
}
trap cleanup EXIT
touch .zcloud-install
printf 'POSTGRES_USER=qa\nPOSTGRES_DB=qa\nPOSTGRES_PASSWORD=%s\n' "$(openssl rand -hex 24)" > .env
printf 'COMPOSE_PROJECT_NAME=%s\nZCLOUD_SITE=:80\nZCLOUD_AUTH_ENCRYPTION_KEY=%s\n' "$project" "$(openssl rand -hex 32)" >> .env
mkdir build runtime socket state
chmod 750 socket
chgrp 1000 socket
tar -C "$repo" --exclude=node_modules --exclude=dist --exclude='.env*' -cf - \
  .dockerignore package.json pnpm-lock.yaml pnpm-workspace.yaml tsconfig.base.json \
  apps/api apps/web/package.json engine packages/database | tar -C build -xf -
# Exercise migration and seed from a private checkout (umask 077).
chmod 0600 build/{package.json,pnpm-lock.yaml,pnpm-workspace.yaml,tsconfig.base.json} \
  build/{apps/api,packages/database}/{package.json,tsconfig.json}
chmod -R go-rwx build/packages/database/prisma
cat > runtime/Dockerfile <<'IMAGE'
FROM node:24.24.0-alpine
RUN mkdir /state && touch /state/.keep && chown -R node:node /state
COPY --chown=node:node control.mjs /control.mjs
USER node
HEALTHCHECK --interval=1s CMD test -f /state/ready
CMD ["node","-e","const fs=require('node:fs'); process.on('SIGTERM',()=>{fs.writeFileSync('/state/saved','flushed');process.exit(0)});fs.writeFileSync('/state/ready','');setInterval(()=>{},1000)"]
IMAGE
cat > runtime/control.mjs <<'CONTROL'
import { writeFileSync } from 'node:fs';
writeFileSync('/state/checking', '');
await new Promise(resolve => setTimeout(resolve, 8000));
console.log(JSON.stringify({ state: 'unpaired' }));
CONTROL
if "$drill"; then
  mkdir runtime/{bot,runtime}
  cp "$repo/runtime/auth.mjs" runtime/runtime/
  cp "$repo/test/fixtures/baileys.mjs" runtime/bot/baileys.mjs
  printf '%s\n' 'COPY --chown=node:node runtime/ /runtime/' 'COPY --chown=node:node bot/ /bot/' >> runtime/Dockerfile
fi
if "$performance"; then
  printf '%s\n' 'console.log(JSON.stringify({state:"unpaired"}))' > runtime/control.mjs
  sed -i 's/--interval=1s/--interval=10s/' runtime/Dockerfile
fi
image=$(docker build -q -t "$project:runtime" runtime)
[[ $image =~ ^sha256:[a-f0-9]{64}$ ]]
printf 'ZCLOUD_WHATSAPP_IMAGE_ID=%s\n' "$image" >> .env
cat > compose.yml <<'YAML'
networks:
  default:
    internal: true
services:
  agent:
    build:
      context: ./build
      dockerfile: engine/Dockerfile
    network_mode: none
    init: true
    volumes: ["/var/run/docker.sock:/var/run/docker.sock", "./state:/state", "./socket:/socket"]
    environment:
      ZCLOUD_WHATSAPP_IMAGE_ID: ${ZCLOUD_WHATSAPP_IMAGE_ID:?}
      ZCLOUD_STATE_DIR: /state
      ZCLOUD_AGENT_SOCKET: /socket/agent.sock
      ZCLOUD_AGENT_GROUP: "1000"
  postgres:
    image: postgres:16-alpine
    environment:
      POSTGRES_DB: qa
      POSTGRES_USER: qa
      POSTGRES_HOST_AUTH_METHOD: trust
    healthcheck:
      test: ["CMD", "pg_isready", "-U", "qa", "-d", "qa", "-h", "127.0.0.1"]
      interval: 1s
      retries: 40
  api:
    build:
      context: ./build
      dockerfile: apps/api/Dockerfile
    init: true
    volumes: ["./socket:/socket:ro"]
    environment:
      ZCLOUD_AGENT_SOCKET: /socket/agent.sock
      ZCLOUD_AUTH_ENCRYPTION_KEY: ${ZCLOUD_AUTH_ENCRYPTION_KEY}
      ZCLOUD_AUTH_ORIGIN: https://qa.example.test
      DATABASE_URL: postgresql://qa@postgres:5432/qa
YAML
if "$performance"; then
  # Reuse the disposable worker stack. No host ports or provider credentials.
  tar -C "$repo" --exclude=node_modules --exclude=.next --exclude='.env*' -cf - apps/web | tar -C build -xf -
  cp "$repo/infra/Caddyfile" .
  cp "$repo/test/fixtures/performance.yml" .
  compose+=(-f performance.yml)
fi
if [[ ${1:-} == --crash ]]; then
  mkdir qa
  cp "$repo/test/fixtures/midtrans.mjs" qa/
  chmod 755 qa
  chmod 644 qa/midtrans.mjs
  printf 'ZCLOUD_MIDTRANS_SERVER_KEY=%s\n' "$(openssl rand -hex 24)" >> .env
  cat > crash.yml <<'YAML'
services:
  api:
    command: ["node", "--import", "/qa/midtrans.mjs", "apps/api/dist/server.js"]
    volumes: ["./qa:/qa:ro"]
    environment:
      ZCLOUD_MIDTRANS_SERVER_KEY: ${ZCLOUD_MIDTRANS_SERVER_KEY}
      ZCLOUD_MIDTRANS_PRODUCTION: "false"
YAML
  compose+=(-f crash.yml)
fi
sql() { "${compose[@]}" exec -T postgres psql -v ON_ERROR_STOP=1 -U qa -At "$@"; }
agent() { "${compose[@]}" exec -T agent node --disable-warning=ExperimentalWarning engine/cli.mjs "$@"; }
"${compose[@]}" build
"${compose[@]}" up -d --wait postgres agent
agent node bootstrap >/dev/null
agent node status | python3 -Ic 'import json,sys; assert json.load(sys.stdin)["runtimeReady"] is True'
python3 -IB - "$repo" "$image" "$("${compose[@]}" ps -q agent)" <<'PY'
from pathlib import Path
import runpy, sys
repo, image, cid = sys.argv[1:]
doctor = runpy.run_path(repo + "/infra/doctor.py")
assert doctor["agent"](Path.cwd(), {"ZCLOUD_AGENT_DIR": str(Path.cwd() / "socket")})
assert doctor["runtime"](cid, {"ZCLOUD_WHATSAPP_IMAGE_ID": image})
other = doctor["run"]("docker", "inspect", "--type=container", "--format", "{{.Image}}", cid)
assert not doctor["runtime"](cid, {"ZCLOUD_WHATSAPP_IMAGE_ID": other})
print("PASS doctor agent and runtime")
PY
if "$drill"; then agent node set drill --cpu-milli 750 --memory-mib 1024 >/dev/null; fi
scope=$(agent node scope)
[[ $scope =~ ^[a-f0-9]{32}$ ]]
"${compose[@]}" run --rm --no-deps -T api sh apps/api/deploy-db.sh --seed >/dev/null
if "$performance"; then
  agent node set qa --cpu-milli 2000 --memory-mib 2048 >/dev/null
  "${compose[@]}" up -d api web proxy
  python3 -IB "$repo/test/performance.py" "$project" "$scope" "$1"
  exit 0
fi
if [[ ${1:-} == --billing ]]; then
  agent node set qa --cpu-milli 1000 --memory-mib 1024 >/dev/null
  "${compose[@]}" run --rm --no-deps -T -w /app/apps/api api node --input-type=module < "$repo/test/fixtures/billing-race.mjs"
  exit 0
fi
if [[ ${1:-} == --crash ]]; then
  source "$repo/test/fixtures/crash-worker.sh"
  exit 0
fi
sql <<'SQL'
INSERT INTO users (id,name,email,"passwordHash","updatedAt") VALUES ('buyer','QA','buyer@example.test','disabled',now());
INSERT INTO orders (id,"userId","planId",status,"amountIDR","idempotencyKey","updatedAt")
  SELECT 'order','buyer',id,'PAID',45000,'qa',now() FROM plans WHERE slug='starter';
INSERT INTO invoices (id,number,"userId","orderId","amountIDR",status,"dueAt","paidAt","updatedAt")
  VALUES ('invoice','QA','buyer','order',45000,'PAID',now(),now(),now());
INSERT INTO payments (id,"invoiceId",provider,"externalId","amountIDR",status,"paidAt","updatedAt")
  VALUES ('payment','invoice','manual','qa',45000,'SETTLED',now(),now());
SQL
age-keygen -o identity 2>/dev/null
"${compose[@]}" up -d api
if "$drill"; then
  "${compose[@]}" exec -T -w /app/apps/api api node --input-type=module < "$repo/test/fixtures/drill-account.mjs" > account.json
fi
identity=$(printf invoice | sha256sum | cut -c1-32)
bot="zc-$scope-order-${identity:0:26}"
for _ in {1..150}; do
  if docker exec "$bot" test -e /state/checking 2>/dev/null; then break; fi
  sleep .4
done
docker exec "$bot" test -e /state/checking
if "$drill"; then
  docker exec -i "$bot" node --input-type=module <<'JS'
import { authSession } from '/runtime/auth.mjs';
import { mkdirSync, writeFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
const auth = authSession();
await auth.update({ registered: true, recoveryTest: 'synthetic-only' });
await auth.persist();
mkdirSync('/state/bot', { recursive: true });
writeFileSync('/state/bot/config.json', JSON.stringify({ fixture: 'qa' }));
const db = new DatabaseSync('/state/bot/fixture.sqlite');
db.exec("CREATE TABLE marker (value TEXT); INSERT INTO marker VALUES ('before-snapshot')");
db.close();
JS
  date +%s > checkpoint
fi
test "$(sql -c 'SELECT count(*) FROM subscriptions')" = 0
if [[ ${1:-} == --save-fixture ]]; then
  ZCLOUD_BACKUP_DEPLOYMENT="$root" ZCLOUD_BACKUP_DIR="$recovery/queue" \
    ZCLOUD_BACKUP_RECIPIENT="$(age-keygen -y identity)" python3 -IB "$repo/infra/backup_jobs.py" snapshot
  ln -s "$recovery/queue/pending" out
else
  bash "$repo/backup.sh" "$root/out" "$(age-keygen -y identity)" "$root"
fi
bash "$repo/restore.sh" out/*.tar.age --identity identity --prepare "$recovery/restored"
ln -s "$recovery/restored" restored
(cd restored && sha256sum -c SHA256SUMS >/dev/null && test -f COMPLETE)
cmp .env restored/.env
test "$(cat restored/volumes.txt)" = "$bot-session"
test "$(tar -xOf "restored/volumes/$bot-session.tar.gz" ./saved)" = flushed
sql -c 'CREATE DATABASE recovered'
"${compose[@]}" exec -T postgres pg_restore --exit-on-error -U qa -d recovered < restored/postgres.dump
for db in qa recovered; do
  result=$(sql -d "$db" <<'SQL'
SELECT m."engineIdentity" FROM managed_instances m
  JOIN subscriptions s ON s.id=m."subscriptionId" AND s."userId"=m."ownerId"
  JOIN invoices i ON i."subscriptionId"=s.id AND i."userId"=m."ownerId"
  JOIN orders o ON o.id=i."orderId" AND o."subscriptionId"=s.id AND o."userId"=m."ownerId"
  JOIN payments p ON p."invoiceId"=i.id AND p."amountIDR"=i."amountIDR"
  WHERE m."ownerId"='buyer' AND s.status='ACTIVE' AND p.status='SETTLED' AND i.status='PAID'
    AND (SELECT count(*) FROM subscriptions)=1 AND (SELECT count(*) FROM managed_instances)=1;
SQL
)
  test "$result" = "$identity"
done
python3 - "$scope" "$identity" <<'PY'
import sqlite3, sys
db = sqlite3.connect("file:restored/node.sqlite?mode=ro", uri=True)
scope, identity = sys.argv[1:]
assert db.execute("pragma integrity_check").fetchone() == ("ok",)
assert db.execute("select scope from node").fetchone() == (scope,)
assert db.execute("select id, identity, desired from instances").fetchall() == [('order-'+identity[:26], identity, 'running')]
assert db.execute("select count(*) from session_keys where length(secret)>0").fetchone() == (1,)
PY
test "$(docker inspect -f '{{.State.Running}}' "$bot")" = true
test "$(agent node scope)" = "$scope"
"${compose[@]}" exec -T api node -e "fetch('http://127.0.0.1:4000/healthz').then(r=>process.exit(r.ok?0:1))"
echo 'PASS: worker shutdown, single paid subscription, ownership, session key, volume flush, restore and service restart'

if [[ ${1:-} == --save-fixture ]]; then
  # Export only this run's synthetic, already verified backup for the XFS drill.
  mkdir -m 700 "$2"
  cp -a "$recovery/restored" "$2/snapshot"
  cp identity "$2/identity"
  cp out/*.tar.age "$2/"
fi

if "$drill"; then
  mkdir -m 700 "$2"
  cp identity account.json checkpoint out/*.tar.age "$2/"
  (cd restored && sha256sum .env node.sqlite postgres.dump volumes/*.tar.gz) > "$2/expected"
  date +%s > "$2/cutoff"
fi
