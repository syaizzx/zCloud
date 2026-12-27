#!/usr/bin/env bash
set -Eeuo pipefail
umask 077

fail() { printf 'zCloud reset: %s\n' "$*" >&2; exit 1; }

if [[ "${1:-}" != '--yes' || $# -ne 1 ]]; then
  cat <<'HELP'
Reset instalasi uji di /opt/zcloud.

Menghapus semua instance pada node, volume data bot dan sesi WhatsApp,
database web beserta akun, langganan dan tagihan, serta konfigurasi dan
sertifikat deployment zCloud. Kode bot di checkout tidak dihapus.

Perintah ini tidak dapat dibatalkan. Untuk menjalankannya:
  sudo bash reset-test.sh --yes

Pastikan data tersebut memang instalasi uji sebelum melanjutkan.
HELP
  exit 1
fi
((EUID == 0)) || fail 'Jalankan dengan sudo.'
deploy=/opt/zcloud
[[ -f "$deploy/.zcloud-install" && -f "$deploy/.env" && -f "$deploy/compose.yml" ]] ||
  fail 'Deployment /opt/zcloud tidak ditemukan atau belum lengkap.'
cd "$deploy"
exec 9>"$deploy/.install.lock"
flock -n 9 || fail 'Installer atau reset lain sedang berjalan.'

unset COMPOSE_FILE COMPOSE_PROFILES COMPOSE_PROJECT_NAME DOCKER_HOST DOCKER_CONTEXT
unset ZCLOUD_SITE ZCLOUD_BIND ZCLOUD_HTTP_PORT ZCLOUD_AUTH_ORIGIN POSTGRES_DB POSTGRES_USER POSTGRES_PASSWORD
unset ZCLOUD_AGENT_DIR ZCLOUD_STATE_DIR ZCLOUD_DOCKER_SOCKET ZCLOUD_MIDTRANS_SERVER_KEY ZCLOUD_MIDTRANS_PRODUCTION
compose=(docker compose --env-file "$deploy/.env" -f "$deploy/compose.yml")
site=$(sed -n 's/^ZCLOUD_SITE=//p' "$deploy/.env")
if [[ "$site" != ':80' ]]; then compose+=(-f "$deploy/compose.https.yml"); fi

agent=$("${compose[@]}" ps -q agent)
[[ -n "$agent" ]] || fail 'Agent belum berjalan. Jalankan deployment lalu coba lagi.'
state_dir=$(docker inspect --format '{{range .Mounts}}{{if eq .Destination "/var/lib/zcloud-engine"}}{{.Source}}{{end}}{{end}}' "$agent")
[[ "$state_dir" == /* && "$state_dir" != / && -d "$state_dir" && -f "$state_dir/node.sqlite" ]] ||
  fail 'Folder database node tidak ditemukan pada agent.'
scope=$("${compose[@]}" exec -T agent node --disable-warning=ExperimentalWarning engine/cli.mjs node scope)
[[ "$scope" =~ ^[a-f0-9]{32}$ ]] || fail 'Identitas node tidak valid.'

printf 'Menghentikan akses web dan pemrosesan otomatis…\n'
"${compose[@]}" stop proxy web api

# The CLI validates ownership before removing each container, volume, and network.
raw=$("${compose[@]}" exec -T agent node --disable-warning=ExperimentalWarning engine/cli.mjs instance list)
parsed=$(printf '%s' "$raw" | python3 -c 'import json,sys; rows=json.load(sys.stdin); print("\n".join(row["id"] for row in rows))') || fail 'Daftar instance tidak dapat dibaca.'
mapfile -t instances <<< "$parsed"
for instance in "${instances[@]}"; do
  [[ -z "$instance" ]] && continue
  [[ "$instance" =~ ^[a-z0-9][a-z0-9-]{0,31}$ ]] || fail 'ID instance tidak valid. Proses dihentikan.'
  printf 'Menghapus instance %s…\n' "$instance"
  "${compose[@]}" exec -T agent node --disable-warning=ExperimentalWarning engine/cli.mjs instance delete "$instance" --yes >/dev/null
done
remaining_instances=$("${compose[@]}" exec -T agent node --disable-warning=ExperimentalWarning engine/cli.mjs instance list)
printf '%s' "$remaining_instances" | python3 -c 'import json,sys; assert json.load(sys.stdin) == []' ||
  fail 'Masih ada instance pada node. Proses dihentikan.'

# Refuse to erase the engine database if any labelled resources were left behind.
for kind in container volume network; do
  if [[ "$kind" == container ]]; then
    remaining=$(docker container ls --all --filter "label=io.zcloud.node=$scope" --format '{{.ID}}')
  elif [[ "$kind" == volume ]]; then
    remaining=$(docker volume ls --filter "label=io.zcloud.node=$scope" --format '{{.Name}}')
  else
    remaining=$(docker network ls --filter "label=io.zcloud.node=$scope" --format '{{.ID}}')
  fi
  [[ -z "$remaining" ]] || fail "Masih ada $kind milik node. Periksa sumbernya sebelum melanjutkan."
done

storage=$(sed -n 's/^ZCLOUD_XFS_STORAGE_DIR=//p' "$deploy/.env")
if [[ -n "$storage" ]]; then
  [[ "$(findmnt -nro FSTYPE -M "$storage")" == xfs ]] || fail 'Mount XFS tidak aktif.'
  marker="$storage/.zcloud-node-scope"
  if [[ -f "$marker" ]]; then
    [[ ! -L "$marker" && "$(cat "$marker")" == "$scope" ]] || fail 'Pemilik mount berbeda.'
    if compgen -G "$storage/zc-*" >/dev/null; then fail 'Masih ada data instance pada mount.'; fi
    rm -- "$marker"
  fi
fi

printf 'Menghapus database web dan konfigurasi deployment uji…\n'
"${compose[@]}" down --volumes
rm -f -- "$state_dir/node.sqlite" "$state_dir/node.sqlite-wal" "$state_dir/node.sqlite-shm"
rm -f -- "$deploy/.env" "$deploy/admin.credentials" "$deploy/.zcloud-admin-setup"

printf '\nReset selesai. Jalankan installer dari checkout untuk membuat admin dan konfigurasi baru.\n'
