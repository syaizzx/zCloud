#!/usr/bin/env bash
# Only for the disposable I2 guest, using the offline synthetic adapter.
set -Eeuo pipefail
umask 077
[[ $EUID == 0 && -f /run/i2-guest && $(systemd-detect-virt) == qemu ]]
[[ $PWD == /opt/i2/legacy || $PWD == /opt/i2/fresh || $PWD == /opt/i2/panel ]]
[[ -f .zcloud-install && -f .env ]]
unset COMPOSE_FILE COMPOSE_PROJECT_NAME DOCKER_HOST DOCKER_CONTEXT
test "$(docker context show)" = default
verify=$(dirname "$(realpath "$0")")/installer-state.py
agent() { docker compose exec -T agent node --disable-warning=ExperimentalWarning engine/cli.mjs "$@"; }
scope=$(agent node scope)
[[ $scope =~ ^[0-9a-f]{32}$ ]]
bot="zc-$scope-i2fixture"
healthy() {
  for _ in {1..40}; do
    if [[ $(docker inspect -f '{{.State.Health.Status}}' "$bot") == healthy ]]; then return 0; fi
    sleep 2
  done
  return 1
}
case "${1:-}" in
  seed)
    [[ ! -e ../${PWD##*/}.proof ]]
    [[ -z $(docker ps -aq --filter "label=io.zcloud.node=$scope") ]]
    docker compose exec -T postgres psql -X -v ON_ERROR_STOP=1 -U zcloud <<'SQL'
INSERT INTO users (id,name,email,"passwordHash","updatedAt")
VALUES ('i2buyer','QA installer','buyer@example.test','disabled',now());
SQL
    docker compose exec -T -e ZCLOUD_INSTANCE_IDENTITY="$(openssl rand -hex 16)" \
      -e ZCLOUD_ORDER_CPU=500 -e ZCLOUD_ORDER_MEMORY=512 -e ZCLOUD_ORDER_STORAGE=16 \
      agent node engine/cli.mjs instance create i2fixture --plan starter --runtime whatsapp >/dev/null
    healthy
    docker exec -i "$bot" node --input-type=module <<'JS'
import { authSession } from './auth.mjs';
import { writeFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
const auth = authSession();
await auth.update({ registered: true, recoveryTest: 'synthetic-only' });
await auth.persist();
writeFileSync('/state/bot/config.json', JSON.stringify({ fixture: 'i2' }), { flag: 'wx' });
const db = new DatabaseSync('/state/bot/state.sqlite');
db.exec("CREATE TABLE marker (value TEXT); INSERT INTO marker VALUES ('before upgrade')");
db.close();
JS
    python3 -IB "$verify" capture
    ;;
  compare)
    healthy
    agent node verify-restore >/dev/null
    python3 -IB "$verify" compare
    ;;
  rollback)
    healthy
    python3 -IB "$verify" compare
    original=$(docker inspect -f '{{.Image}}' "$bot")
    [[ $original =~ ^sha256:[a-f0-9]{64}$ ]]
    before=$(docker inspect -f '{{.Id}}' "$bot")
    candidate=$(printf 'FROM %s\nCMD ["node","-e","process.exit(1)"]\n' "$original" | docker build -q -)
    [[ $candidate =~ ^sha256:[a-f0-9]{64}$ && $candidate != "$original" ]]
    if docker compose exec -T -e ZCLOUD_WHATSAPP_IMAGE_ID="$candidate" agent node engine/cli.mjs runtime rollout; then
      echo 'A broken runtime was accepted' >&2
      exit 1
    fi
    healthy
    [[ $(docker inspect -f '{{.Image}}' "$bot") == "$original" ]]
    [[ $(docker inspect -f '{{.Id}}' "$bot") != "$before" ]]
    python3 -IB "$verify" compare
    echo 'PASS worker restored previous runtime after failed rollout'
    ;;
  *) exit 2 ;;
esac
