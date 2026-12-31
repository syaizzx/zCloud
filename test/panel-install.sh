#!/usr/bin/env bash
# Only on a disposable Linux Docker runner. Never invoke full hosting installation.
set -Eeuo pipefail
(( EUID == 0 ))
umask 077
cd "$(dirname "$0")/.."
root=$(mktemp -d /var/tmp/zc-panel-XXXXXXXX)
unset COMPOSE_FILE COMPOSE_PROJECT_NAME COMPOSE_PROFILES
cleanup() {
  local dir project
  for dir in "$root/demo" "$root/panel"; do
    [[ -f "$dir/.env" ]] || continue
    project=$(sed -n 's/^COMPOSE_PROJECT_NAME=//p' "$dir/.env")
    [[ $project =~ ^zc(demo|panel)[0-9a-f]{20}$ ]] || return 1
    (cd "$dir" && docker compose -p "$project" down --volumes --rmi local) >>"$root/log" 2>&1 || return 1
  done
  rm -rf -- "$root"
}
trap cleanup EXIT
trap 'echo "Installer QA failed at line $LINENO" >&2' ERR
run_install() {
  # A systemd job may have neither HOME nor XDG_STATE_HOME.
  env -i PATH="$PATH" bash install.sh --non-interactive "$@" >>"$root/log" 2>&1
}
reject() {
  if run_install "$@"; then echo "Expected rejection" >&2; exit 1; fi
}
reject --demo --public-ip --dir "$root/invalid"
reject --demo --domain demo.example.test --dir "$root/invalid"
reject --demo --panel-only --dir "$root/invalid"
mkdir "$root/hosting"
touch "$root/hosting/.zcloud-install"
reject --panel-only --dir "$root/hosting"
for mode in demo panel; do
  port=$(python3 -IB -c 'import socket; s=socket.socket(); s.bind(("127.0.0.1", 0)); print(s.getsockname()[1])')
  dir="$root/$mode"
  option=--panel-only
  if [[ $mode == demo ]]; then option=--demo; fi
  run_install "$option" --dir "$dir" --port "$port"
  grep -qx "ZCLOUD_MODE=$mode" "$dir/.env"
  [[ ! -e "$dir/.engine" && ! -e "$dir/.agent" ]]
  bash doctor.sh --dir "$dir"
  for probe in livez readyz; do
    curl -fsS --noproxy '*' --max-time 5 "http://127.0.0.1:$port/$probe" | grep -q '"service":"zcloud-api"'
  done
  [[ $(curl -sS --noproxy '*' --max-time 5 -o /dev/null -w '%{http_code}' "http://127.0.0.1:$port/internal/metrics") == 404 ]]
  # A local migration absent from PostgreSQL must be diagnosed without applying it.
  missing="$dir/packages/database/prisma/migrations/20991231000000_qa_missing"
  mkdir "$missing"
  echo 'SELECT 1;' > "$missing/migration.sql"
  code=0
  bash doctor.sh --dir "$dir" --json > "$root/report" || code=$?
  [[ $code == 2 ]]
  python3 -IB - "$root/report" <<'PY'
import json, sys
with open(sys.argv[1]) as f:
    data = json.load(f)
assert data["exitCode"] == 2
assert [k for k, v in data["checks"].items() if v["status"] == "FAIL"] == ["migrations"]
assert data["checks"]["agent"]["status"] == "SKIP"
PY
  mv "$missing" "$root/removed-$mode"
  (
    cd "$dir"
    [[ $(docker compose ps --services | sort | xargs) == 'api postgres proxy web' ]]
    [[ $(docker compose port proxy 80) == "127.0.0.1:$port" ]]
    api=$(docker compose ps -q api)
    [[ $(docker inspect -f '{{len .Mounts}}' "$api") == 0 ]]
    if [[ $mode == demo ]]; then
      networks=$(docker inspect -f '{{range .NetworkSettings.Networks}}{{println .NetworkID}}{{end}}' "$api")
      [[ -n $networks ]]
      for network in $networks; do
        [[ $(docker network inspect -f '{{.Internal}}' "$network") == true ]]
      done
    fi
  )
  echo "Qa!$(od -An -N20 -tx1 /dev/urandom | tr -d ' \n')" > "$root/password"
  python3 -IB test/panel-api.py "$port" new < "$root/password"
  if [[ $mode == demo ]]; then
    reject --demo --dir "$dir"
    reject --panel-only --dir "$dir"
  else
    grep -E '^(POSTGRES_PASSWORD|ZCLOUD_AUTH_ENCRYPTION_KEY|COMPOSE_PROJECT_NAME)=' "$dir/.env" > "$root/initial"
    run_install --dir "$dir"
    grep -qx ZCLOUD_MODE=panel "$dir/.env"
    grep -E '^(POSTGRES_PASSWORD|ZCLOUD_AUTH_ENCRYPTION_KEY|COMPOSE_PROJECT_NAME)=' "$dir/.env" | cmp -s "$root/initial" -
    python3 -IB test/panel-api.py "$port" existing < "$root/password"
  fi
  echo "PASS $mode, login, no sales or trial allocation"
done
