#!/usr/bin/env bash
# Temporary internal network with no published ports or Docker socket in the containers.
set -Eeuo pipefail
(( EUID == 0 ))
cd "$(dirname "$0")/.."
repo=$PWD
umask 077
root=$(mktemp -d /var/tmp/zc-monitor-XXXXXXXX)
project=zcmonitor$(openssl rand -hex 8)
cd "$root"
compose=(docker compose --env-file /dev/null -p "$project" -f compose.yml)
cleanup() {
  if [[ -f compose.yml ]]; then "${compose[@]}" down --volumes --rmi local >/dev/null; fi
  if mountpoint -q "$root/pool"; then umount "$root/pool" || return 1; fi
  rm -rf -- "$root"
}
trap cleanup EXIT
trap 'echo "Monitoring QA failed at line $LINENO" >&2' ERR
touch .zcloud-install
mkdir socket backups pool
fallocate -l 768M pool.xfs
mkfs.xfs -K pool.xfs >/dev/null
mount -t xfs -o loop,prjquota,nodev,nosuid,noexec pool.xfs pool
chmod 755 socket
printf 'ZCLOUD_MODE=whatsapp\nZCLOUD_XFS_STORAGE_DIR=%s\n' "$root/pool" > .env
cat > compose.yml <<'YAML'
networks:
  default:
    internal: true
services:
  postgres:
    image: postgres:16-alpine
    environment:
      POSTGRES_HOST_AUTH_METHOD: trust
    healthcheck:
      test: ["CMD", "pg_isready", "-U", "postgres", "-h", "127.0.0.1"]
      interval: 1s
      retries: 40
  agent:
    image: node:24.24.0-alpine
    network_mode: none
    working_dir: /app
    command: ["sh", "engine/start-agent.sh"]
    volumes: ["${QA_REPO}/engine:/app/engine:ro", "./socket:/socket"]
    environment:
      ZCLOUD_AGENT_SOCKET: /socket/agent.sock
      ZCLOUD_AGENT_GROUP: "1000"
  api:
    build:
      context: ${QA_REPO}
      dockerfile: apps/api/Dockerfile
    init: true
    read_only: true
    tmpfs: [/tmp]
    volumes: ["./socket:/socket:ro"]
    environment:
      ZCLOUD_AGENT_SOCKET: /socket/agent.sock
      DATABASE_URL: postgresql://postgres@postgres:5432/postgres
      ZCLOUD_AUTH_ENCRYPTION_KEY: ${QA_KEY}
YAML
export QA_REPO=$repo QA_KEY=$(openssl rand -hex 32)
"${compose[@]}" build api
"${compose[@]}" up -d --wait postgres agent
"${compose[@]}" run --rm --no-deps -T api sh apps/api/deploy-db.sh >/dev/null
sql() { "${compose[@]}" exec -T postgres psql -U postgres -Atq -v ON_ERROR_STOP=1 -c "$1"; }
# Hold the actual worker lease beyond its 120 s grace period. This is a fresh QA database.
sql "SET application_name = 'qa-holder'; SELECT pg_advisory_lock(560083,1); SELECT pg_sleep(240)" >/dev/null 2>&1 &
holder=$!
for _ in {1..30}; do
  [[ $(sql "select count(*) from pg_locks where locktype='advisory' and granted") == 1 ]] && break
  sleep 1
done
[[ $(sql "select count(*) from pg_locks where locktype='advisory' and granted") == 1 ]]
"${compose[@]}" up -d api
api=$("${compose[@]}" ps -q api)
check() {
  docker exec "$api" node -e '
    const status = async path => (await fetch("http://127.0.0.1:4000/" + path, {signal: AbortSignal.timeout(4000)})).status;
    (async () => {
      const values = await Promise.all(["livez", "healthz", "readyz"].map(status));
      if (values.join(",") !== process.argv[1]) process.exitCode = 1;
    })().catch(() => {process.exitCode = 1});' "$1"
}
wait_for() {
  for _ in {1..25}; do
    if check "$1"; then return; fi
    sleep 1
  done
  return 1
}
wait_for 200,200,200
cat > hook <<'HOOK'
#!/bin/bash
echo "$1 $2" >> events
HOOK
chmod 700 hook
monitor() {
  local rc=0
  python3 -IB "$repo/infra/monitor.py" --dir "$root" --state-dir "$root/state" --backup-dir "$root/backups" \
    --notify "$root/hook" --min-free-mib "${2:-1}" || rc=$?
  [[ $rc == "$1" ]]
}
monitor 1
monitor 1
[[ $(cat state/events) == "backup failed" ]]
recipient=$(age-keygen 2>/dev/null | age-keygen -y)
printf 'synthetic' | age -r "$recipient" > "backups/zcloud-$(date -u +%Y%m%dT%H%M%SZ)-abcdefgh.tar.age"
monitor 0
monitor 1 768
monitor 0
echo "PASS missing backup and low disk threshold with recovery"
docker run --rm --network "${project}_default" node:24.24.0-alpine node -e '
  fetch("http://api:4000/internal/metrics", {headers: {"X-Forwarded-For":"127.0.0.1","X-ZCloud-Client-IP":"127.0.0.1"}})
    .then(r=>{if(r.status!==404)process.exitCode=1})'
echo "PASS initial probes and denial from a separate container"
"${compose[@]}" stop agent
wait_for 200,200,503
monitor 1
docker exec "$api" wget -qO- http://127.0.0.1:4000/internal/metrics | grep -qx 'zcloud_agent_up 0'
"${compose[@]}" start agent
wait_for 200,200,200
monitor 0
echo "PASS agent outage and recovery"
for _ in {1..70}; do
  if check 200,200,503; then break; fi
  sleep 2
done
check 200,200,503
monitor 1
docker exec "$api" wget -qO- http://127.0.0.1:4000/internal/metrics | grep -qx 'zcloud_provisioning_up 0'
[[ $(sql "select pg_terminate_backend(pid) from pg_stat_activity where application_name='qa-holder'") == t ]]
wait "$holder" || :
wait_for 200,200,200
monitor 0
echo "PASS stalled provisioning and recovery after releasing the worker lease"
"${compose[@]}" stop postgres
wait_for 200,503,503
monitor 1
"${compose[@]}" up -d --wait postgres
wait_for 200,200,200
monitor 0
echo "PASS PostgreSQL outage and recovery"
"${compose[@]}" stop api
monitor 1
monitor 1
"${compose[@]}" start api
wait_for 200,200,200
monitor 0
echo "PASS API outage and recovery"
for check in backup disk agent provisioning database api; do
  [[ $(grep "^$check " state/events) == "$check failed"$'\n'"$check recovered" ]]
done
[[ $(wc -l < state/events) == 12 ]]
echo "PASS six paired alerts and no duplicate events"
