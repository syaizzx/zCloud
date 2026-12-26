#!/usr/bin/env bash
set -Eeuo pipefail
umask 077

fail() { printf 'zCloud backup: %s\n' "$*" >&2; exit 1; }
[[ "$#" == 1 || "$#" == 2 ]] || fail 'Pemakaian: sudo bash backup.sh FOLDER_BACKUP [FOLDER_DEPLOYMENT]'
((EUID == 0)) || fail 'Jalankan dengan sudo.'
mkdir -p -- "$1"
destination=$(cd -- "$1" && pwd -P)
cd -- "${2:-/opt/zcloud}"
[[ -f .zcloud-install && -f .env ]] || fail 'Folder deployment zCloud tidak ditemukan.'
exec 9>.install.lock
flock -n 9 || fail 'Installer atau backup lain sedang berjalan.'
compose=(docker compose --env-file .env -f compose.yml)
if ! grep -qx 'ZCLOUD_SITE=:80' .env; then compose+=(-f compose.https.yml); fi

scope=$("${compose[@]}" exec -T agent node --disable-warning=ExperimentalWarning engine/cli.mjs node scope)
[[ "$scope" =~ ^[a-f0-9]{32}$ ]] || fail 'Scope node tidak valid.'
api_id=$("${compose[@]}" ps --status running -q api)
running_ids=$(docker container ls --filter "label=io.zcloud.node=$scope" --format '{{.ID}}')
readarray -t containers <<< "$running_ids"
backup_dir=$(mktemp -d "$destination/zcloud-$(date -u +%Y%m%dT%H%M%SZ)-XXXXXX")
printf '%s\n' "$scope" > "$backup_dir/node-scope.txt"
restore_services() {
  local code=$?
  trap - EXIT
  if [[ -n "$running_ids" ]]; then docker container start "${containers[@]}" >/dev/null || code=1; fi
  if [[ -n "$api_id" ]]; then "${compose[@]}" start api >/dev/null || code=1; fi
  exit "$code"
}
trap 'exit 130' INT
trap 'exit 143' TERM
trap restore_services EXIT

if [[ -n "$api_id" ]]; then "${compose[@]}" stop --timeout 120 api >/dev/null; fi
if [[ -n "$running_ids" ]]; then docker container stop --timeout 15 "${containers[@]}" >/dev/null; fi

"${compose[@]}" exec -T postgres sh -eu -c 'pg_dump -Fc -U "$POSTGRES_USER" "$POSTGRES_DB"' > "$backup_dir/postgres.dump"
"${compose[@]}" exec -T postgres pg_restore --list < "$backup_dir/postgres.dump" >/dev/null
"${compose[@]}" exec -T agent node --disable-warning=ExperimentalWarning engine/cli.mjs node backup > "$backup_dir/node.sqlite"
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

(
  cd -- "$backup_dir"
  shopt -s nullglob
  sha256sum node-scope.txt postgres.dump node.sqlite volumes.txt volumes/*.tar.gz > SHA256SUMS
)

restore_code=0
if [[ -n "$running_ids" ]]; then docker container start "${containers[@]}" >/dev/null || restore_code=1; fi
if [[ -n "$api_id" ]]; then "${compose[@]}" start api >/dev/null || restore_code=1; fi
trap - EXIT
((restore_code == 0)) || fail "Backup tersimpan di $backup_dir, tetapi sebagian layanan perlu dinyalakan kembali."
touch "$backup_dir/COMPLETE"
printf 'Backup lengkap: %s\n' "$backup_dir"
