#!/usr/bin/env bash
set -Eeuo pipefail
umask 077

fail() { printf 'zCloud backup: %s\n' "$*" >&2; exit 1; }
[[ "$#" == 2 || "$#" == 3 ]] || fail 'Pemakaian: sudo bash backup.sh FOLDER_BACKUP AGE_PUBLIC_KEY [FOLDER_DEPLOYMENT]'
((EUID == 0)) || fail 'Jalankan dengan sudo.'
recipient=$2
[[ $recipient == age1* ]] || fail 'Gunakan kunci publik age (age1...).'
command -v age >/dev/null || fail 'Instal age sebelum backup.'
age -r "$recipient" </dev/null >/dev/null || fail 'Kunci publik age tidak valid.'
mkdir -p -- "$1"
destination=$(cd -- "$1" && pwd -P)
cd -- "${3:-/opt/zcloud}"
[[ -f .zcloud-install && -f .env ]] || fail 'Folder deployment zCloud tidak ditemukan.'
if grep -Eq '^ZCLOUD_MODE=(demo|panel)$' .env; then
  fail 'Backup node memerlukan mode WhatsApp. Cadangkan PostgreSQL dan .env panel secara terpisah.'
fi
grep -q "^ZCLOUD_AUTH_ENCRYPTION_KEY=." .env || fail "Kunci enkripsi panel tidak ditemukan di .env."
exec 9>.install.lock
flock -n 9 || fail 'Installer atau backup lain sedang berjalan.'
compose=(docker compose --env-file .env -f compose.yml)
if ! grep -qx 'ZCLOUD_SITE=:80' .env; then compose+=(-f compose.https.yml); fi

scope=$("${compose[@]}" exec -T agent node --disable-warning=ExperimentalWarning engine/cli.mjs node scope)
[[ "$scope" =~ ^[a-f0-9]{32}$ ]] || fail 'Scope node tidak valid.'
api_id=$("${compose[@]}" ps --status running -q api)
agent_id=$("${compose[@]}" ps --status running -q agent)
[[ -n "$agent_id" ]] || fail 'Agent tidak berjalan.'
restart_agent=false
containers=()
stop_service() {
  local service=$1 id=$2 state
  "${compose[@]}" stop --timeout 120 "$service" >/dev/null
  state=$(docker container inspect --format '{{.State.Status}}:{{.State.ExitCode}}' "$id")
  [[ "$state" == exited:0 ]] || fail "$service tidak berhenti dengan bersih. Backup dibatalkan."
}
running_bots() {
  docker container ls --no-trunc --filter "label=io.zcloud.node=$scope" --format '{{.ID}}'
}
check_stopped() {
  local active
  active=$(running_bots) || fail 'Tidak dapat memeriksa status bot.'
  [[ -z "$active" ]] || fail 'Bot aktif saat pencadangan. Arsip dibatalkan.'
}
# Include bots that were already stopped. A brief restart between two "ps"
# checks still changes StartedAt/FinishedAt, even if the bot exited cleanly.
bot_inventory() {
  local ids
  local -a all_ids
  ids=$(docker container ls --all --no-trunc --filter "label=io.zcloud.node=$scope" --format '{{.ID}}' | LC_ALL=C sort) || return 1
  [[ -n "$ids" ]] || return 0
  readarray -t all_ids <<< "$ids"
  docker container inspect --format '{{.Id}} {{.State.Status}} {{.State.ExitCode}} {{.State.StartedAt}} {{.State.FinishedAt}}' "${all_ids[@]}"
}
backup_dir=$(mktemp -d /var/tmp/zcloud-backup-XXXXXXXX)
partial=''
cleanup() {
  rm -rf -- "$backup_dir"
  if [[ -n "$partial" ]]; then rm -f -- "$partial"; fi
}
trap cleanup EXIT
install -m 600 .env "$backup_dir/.env"
printf '%s\n' "$scope" > "$backup_dir/node-scope.txt"
start_services() {
  local result=0
  if (( ${#containers[@]} )); then docker container start "${containers[@]}" >/dev/null || result=1; fi
  if $restart_agent; then "${compose[@]}" start agent >/dev/null || result=1; fi
  if [[ -n "$api_id" ]]; then "${compose[@]}" start api >/dev/null || result=1; fi
  return "$result"
}
restore_services() {
  local code=$?
  trap - EXIT
  start_services || code=1
  cleanup
  exit "$code"
}
trap 'exit 130' INT
trap 'exit 143' TERM
trap restore_services EXIT

# Drain the worker, then close the agent socket and wait for its child processes.
if [[ -n "$api_id" ]]; then stop_service api "$api_id"; fi
restart_agent=true
stop_service agent "$agent_id"
running_ids=$(running_bots) || fail 'Tidak dapat membaca daftar bot aktif.'
if [[ -n "$running_ids" ]]; then
  readarray -t containers <<< "$running_ids"
  docker container stop --timeout 15 "${containers[@]}" >/dev/null
fi
check_stopped
before=$(bot_inventory) || fail 'Gagal memeriksa kondisi bot sebelum backup.'
declare -A clean=()
while read -r id status code _; do
  [[ -n "$id" ]] || continue
  [[ "$status" == exited || "$status" == created ]] || fail 'Status bot belum stabil. Backup dibatalkan.'
  if [[ "$status" == exited && "$code" == 0 ]]; then clean[$id]=yes; fi
done <<< "$before"
for id in "${containers[@]}"; do
  [[ ${clean[$id]:-} == yes ]] || fail 'Bot tidak berhenti dengan bersih. Backup dibatalkan.'
done

"${compose[@]}" exec -T postgres sh -eu -c 'pg_dump -Fc -U "$POSTGRES_USER" "$POSTGRES_DB"' > "$backup_dir/postgres.dump"
"${compose[@]}" exec -T postgres pg_restore --list < "$backup_dir/postgres.dump" >/dev/null
# Use the shared state mount without starting the HTTP agent.
"${compose[@]}" run --rm --no-deps -T --entrypoint node agent --disable-warning=ExperimentalWarning engine/cli.mjs node backup > "$backup_dir/node.sqlite"
test -s "$backup_dir/node.sqlite"

docker volume ls --filter "label=io.zcloud.node=$scope" --format '{{.Name}}' > "$backup_dir/volumes.txt"
mkdir -- "$backup_dir/volumes"
while IFS= read -r volume; do
  [[ "$volume" =~ ^zc-$scope-[a-z0-9-]+-session$ ]] || fail 'Nama volume tidak valid.'
  docker run --rm --network none --entrypoint tar \
    --mount "type=volume,source=$volume,target=/data,readonly" postgres:16-alpine \
    -czf - -C /data . > "$backup_dir/volumes/$volume.tar.gz"
  gzip -t "$backup_dir/volumes/$volume.tar.gz"
done < "$backup_dir/volumes.txt"
check_stopped
after=$(bot_inventory) || fail 'Gagal memeriksa kondisi bot setelah backup.'
[[ "$before" == "$after" ]] || fail 'Kondisi bot berubah saat penyalinan. Backup dibatalkan.'

(
  cd -- "$backup_dir"
  shopt -s nullglob
  printf "zcloud-backup-v1\n" > FORMAT
  sha256sum FORMAT .env node-scope.txt postgres.dump node.sqlite volumes.txt volumes/*.tar.gz > SHA256SUMS
)

restore_code=0
start_services || restore_code=1
trap cleanup EXIT
touch "$backup_dir/COMPLETE"
partial=$(mktemp "$destination/zcloud-$(date -u +%Y%m%dT%H%M%SZ)-XXXXXXXX.partial")
tar -C "$backup_dir" -cf - . | age -r "$recipient" > "$partial"
archive=${partial%.partial}.tar.age
mv -T -- "$partial" "$archive"
partial=''
printf 'Backup terenkripsi: %s\n' "$archive"
((restore_code == 0)) || fail 'Sebagian layanan perlu dinyalakan kembali.'
