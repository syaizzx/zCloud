#!/usr/bin/env bash
set -Eeuo pipefail
umask 022

fail() { printf 'zCloud: %s\n' "$*" >&2; exit 1; }

usage() {
  cat <<'HELP'
Pemakaian: bash install.sh [--dir DIR] [--port PORT] [--public-ip] [--domain DOMAIN] [--midtrans-key-file FILE]

  --dir DIR        Folder deployment (default /opt/zcloud).
  --port PORT      Port HTTP (default 3000). Akses lokal secara default.
  --public-ip      Buka akses HTTP lewat IP VPS. Bisa dipakai bersama --port.
  --domain DOMAIN  Domain publik untuk HTTPS. Gunakan port 80 dan 443.
  --midtrans-key-file FILE  Baca Server Key Midtrans dari file privat (opsional).
  --help           Tampilkan bantuan.

Jalankan dengan sudo di Ubuntu 24.04. Installer menyiapkan Docker, web,
database, akun operator, agent, dan image WhatsApp. Untuk HTTPS,
arahkan DNS ke VPS dan buka 80/443 sebelum menjalankan installer.
HELP
}

source_dir=$(cd -- "$(dirname -- "$0")" && pwd -P)
install_dir=/opt/zcloud
domain=''
port=''
public_ip=false
midtrans_file=''
while (($#)); do
  case "$1" in
    --dir|--port|--domain|--midtrans-key-file)
      (($# >= 2)) && [[ -n "$2" && "$2" != --* ]] || fail "Nilai untuk $1 diperlukan."
      case "$1" in
        --dir) install_dir=$2 ;;
        --port) port=$2 ;;
        --domain) domain=${2,,} ;;
        --midtrans-key-file) midtrans_file=$2 ;;
      esac
      shift 2
      ;;
    --public-ip) public_ip=true; shift ;;
    --help|-h) usage; exit 0 ;;
    *) fail "Opsi tidak dikenal: $1" ;;
  esac
done

if [[ -n "$domain" ]]; then
  [[ -z "$port" && "$public_ip" == false ]] || fail 'Pilih --domain atau mode HTTP dengan --port dan/atau --public-ip.'
  domain_pattern='^([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]([a-z0-9-]{0,61}[a-z0-9])?$'
  [[ ${#domain} -le 253 && "$domain" =~ $domain_pattern ]] || fail 'Masukkan domain publik yang valid.'
elif [[ -n "$port" ]]; then
  [[ "$port" =~ ^[1-9][0-9]{0,4}$ ]] && ((port <= 65535)) || fail 'Port harus antara 1 dan 65535.'
fi

((EUID == 0)) || fail 'Jalankan dengan sudo agar installer dapat menyiapkan Docker dan agent.'
[[ -f "$source_dir/compose.yml" ]] || fail 'Jalankan installer dari checkout atau arsip repositori zCloud.'
mkdir -p -- "$install_dir" || fail "Tidak dapat menulis ke $install_dir. Gunakan sudo atau --dir."
install_dir=$(cd -- "$install_dir" && pwd -P)
command -v flock >/dev/null || fail 'Perintah flock diperlukan.'
exec 9>"$install_dir/.install.lock"
flock -n 9 || fail 'Instalasi lain sedang berjalan.'

if [[ "$source_dir" != "$install_dir" && ! -f "$install_dir/.zcloud-install" ]]; then
  existing=$(find "$install_dir" -mindepth 1 -maxdepth 1 ! -name .install.lock -print -quit)
  [[ -z "$existing" ]] || fail "Folder $install_dir sudah berisi file. Pilih folder deployment lain."
fi

if ! command -v docker >/dev/null || ! docker compose version >/dev/null 2>&1 || ! command -v curl >/dev/null; then
  ((EUID == 0)) || fail 'Docker Engine, Docker Compose v2 dan curl diperlukan. Jalankan dengan sudo pada Ubuntu 24.04.'
  . /etc/os-release
  [[ "$ID" == ubuntu && "$VERSION_ID" == 24.04 ]] || fail 'Pemasangan dependensi otomatis membutuhkan Ubuntu 24.04.'
  packages=()
  if ! command -v docker >/dev/null; then
    packages+=(docker.io docker-compose-v2)
  elif ! docker compose version >/dev/null 2>&1; then
    if dpkg-query -W -f='${db:Status-Status}' docker-ce 2>/dev/null | grep -qx installed; then
      packages+=(docker-compose-plugin)
    else
      packages+=(docker-compose-v2)
    fi
  fi
  command -v curl >/dev/null || packages+=(curl)
  apt-get update
  apt-get install -y --no-remove "${packages[@]}"
fi

if [[ -d /run/systemd/system ]] && systemctl list-unit-files docker.service --no-legend | grep -q '^docker.service'; then
  systemctl enable --now docker.service >/dev/null
fi
docker_host=${DOCKER_HOST:-$(docker context inspect --format '{{.Endpoints.docker.Host}}')}
[[ "$docker_host" == unix:///* && -S "${docker_host#unix://}" ]] ||
  fail 'Installer memerlukan Docker Engine lokal melalui soket Unix.'
docker_socket=${docker_host#unix://}
docker info --format '{{.ServerVersion}}' >/dev/null || fail 'Docker Engine tidak dapat diakses. Pastikan daemon berjalan dan akun ini punya akses.'
docker compose version >/dev/null || fail 'Docker Compose v2 tidak tersedia.'

env_file="$install_dir/.env"
agent_dir="$install_dir/.agent"
state_dir=${ZCLOUD_STATE_DIR:-}
if [[ -z "$state_dir" && -f "$env_file" ]]; then
  state_dir=$(sed -n 's/^ZCLOUD_STATE_DIR=//p' "$env_file")
fi
state_dir=${state_dir:-${XDG_STATE_HOME:-$HOME/.local/state}/zcloud}
if [[ "$state_dir" != /* ]]; then state_dir="$PWD/$state_dir"; fi
site=:80
bind=127.0.0.1
current_port=3000
if [[ -f "$env_file" ]]; then
  site=$(sed -n 's/^ZCLOUD_SITE=//p' "$env_file")
  bind=$(sed -n 's/^ZCLOUD_BIND=//p' "$env_file")
  current_port=$(sed -n 's/^ZCLOUD_HTTP_PORT=//p' "$env_file")
fi

if [[ -n "$domain" ]]; then
  site=$domain
  bind=0.0.0.0
  current_port=80
elif "$public_ip" || [[ -n "$port" ]]; then
  if [[ "$site" != :80 ]]; then
    site=:80
    bind=127.0.0.1
    current_port=3000
  fi
  current_port=${port:-$current_port}
  if "$public_ip"; then bind=0.0.0.0; fi
fi

auth_origin=''
if [[ "$site" != :80 ]]; then
  auth_origin="https://$site"
elif [[ "$bind" == 127.0.0.1 ]]; then
  auth_origin="http://127.0.0.1:$current_port"
fi

if [[ -n "$midtrans_file" ]]; then
  [[ "$auth_origin" == https://* ]] || fail 'Aktivasi Midtrans memerlukan --domain dengan HTTPS.'
  [[ -f "$midtrans_file" ]] || fail 'File Server Key Midtrans tidak ditemukan.'
  midtrans_key=$(<"$midtrans_file")
  [[ "$midtrans_key" =~ ^(SB-)?Mid-server-[A-Za-z0-9_-]+$ ]] || fail 'Format Server Key Midtrans tidak valid.'
  midtrans_production=true
  if [[ "$midtrans_key" == SB-* ]]; then midtrans_production=false; fi
fi

install -d -m 0750 -o root -g 1000 "$agent_dir"
if [[ ! -d "$state_dir" ]]; then install -d -m 0700 "$state_dir"; fi

config=$(mktemp "$install_dir/.env.XXXXXX")
if [[ -f "$env_file" ]]; then
  sed '/^ZCLOUD_\(SITE\|BIND\|HTTP_PORT\|AUTH_ORIGIN\|AGENT_DIR\|STATE_DIR\|DOCKER_SOCKET\)=/d' "$env_file" > "$config"
fi
if ! grep -q '^POSTGRES_PASSWORD=.' "$config"; then
  pg_password=$(od -An -N24 -tx1 /dev/urandom | tr -d ' \n')
  printf 'POSTGRES_PASSWORD=%s\n' "$pg_password" >> "$config"
fi
printf 'ZCLOUD_SITE=%s\nZCLOUD_BIND=%s\nZCLOUD_HTTP_PORT=%s\nZCLOUD_AUTH_ORIGIN=%s\n'   "$site" "$bind" "$current_port" "$auth_origin" >> "$config"
printf 'ZCLOUD_AGENT_DIR=%s\nZCLOUD_STATE_DIR=%s\nZCLOUD_DOCKER_SOCKET=%s\n' "$agent_dir" "$state_dir" "$docker_socket" >> "$config"
if [[ -n "$midtrans_file" ]]; then
  sed -i '/^ZCLOUD_MIDTRANS_\(SERVER_KEY\|PRODUCTION\)=/d' "$config"
  printf 'ZCLOUD_MIDTRANS_SERVER_KEY=%s\nZCLOUD_MIDTRANS_PRODUCTION=%s\n' "$midtrans_key" "$midtrans_production" >> "$config"
  unset midtrans_key
fi
touch "$install_dir/.zcloud-install"
mv -- "$config" "$env_file"

if [[ "$source_dir" != "$install_dir" ]]; then
  install -m 0644 "$source_dir"/{.dockerignore,compose.yml,compose.https.yml,package.json,pnpm-lock.yaml,pnpm-workspace.yaml,tsconfig.base.json} "$install_dir/"
  tar -C "$source_dir" --exclude=node_modules --exclude=.next --exclude=dist --exclude='.env*' -cf - apps packages engine |
    tar -C "$install_dir" -xf -
  install -D -m 0644 "$source_dir/infra/Caddyfile" "$install_dir/infra/Caddyfile"
fi

cd -- "$source_dir"
docker build --file runtime/Dockerfile.whatsapp --tag zcloud-whatsapp:local runtime

cd -- "$install_dir"
unset ZCLOUD_SITE ZCLOUD_BIND ZCLOUD_HTTP_PORT ZCLOUD_AUTH_ORIGIN POSTGRES_DB POSTGRES_USER POSTGRES_PASSWORD
unset ZCLOUD_AGENT_DIR ZCLOUD_STATE_DIR ZCLOUD_DOCKER_SOCKET ZCLOUD_MIDTRANS_SERVER_KEY ZCLOUD_MIDTRANS_PRODUCTION
compose=(docker compose --env-file "$env_file" -f compose.yml)
curl_args=()
if [[ "$site" == :80 ]]; then
  url="http://127.0.0.1:$current_port"
else
  compose+=(-f compose.https.yml)
  url="https://$site"
  curl_args+=(--resolve "$site:443:127.0.0.1")
fi

"${compose[@]}" build
"${compose[@]}" run --rm --no-deps --entrypoint node agent engine/cli.mjs node bootstrap
"${compose[@]}" up -d --wait --wait-timeout 90 postgres
"${compose[@]}" run --rm --no-deps --entrypoint sh api -c 'pnpm db:migrate && pnpm db:seed'
admin_file="$install_dir/admin.credentials"
fresh_credentials=false
if [[ ! -f "$admin_file" ]]; then
  credentials=$(mktemp "$install_dir/.admin.XXXXXX")
  operator_suffix=$(od -An -N4 -tx1 /dev/urandom | tr -d ' \n')
  operator_password=$(od -An -N24 -tx1 /dev/urandom | tr -d ' \n')
  printf 'operator-%s@zcloud.local\n%s\n' "$operator_suffix" "$operator_password" > "$credentials"
  unset operator_password
  mv -- "$credentials" "$admin_file"
  fresh_credentials=true
fi
admin_result=$("${compose[@]}" run --rm --no-deps -T --entrypoint node api apps/api/dist/bootstrap-admin.js < "$admin_file")
case "$admin_result" in
  ready) ;;
  existing)
    if "$fresh_credentials"; then rm -- "$admin_file"; fi
    ;;
  *) fail 'Installer tidak dapat memverifikasi hasil pembuatan akun operator.' ;;
esac

"${compose[@]}" up -d --wait --wait-timeout 90
for ((attempt=1; attempt<=20; attempt++)); do
  if result=$(curl -fsS --noproxy '*' --connect-timeout 2 --max-time 3 "${curl_args[@]}" "$url/healthz" 2>/dev/null) &&
      [[ "$result" == *'"service":"zcloud-api"'* ]]; then
    printf '\nzCloud berjalan di %s\nFolder deployment: %s\n' "$url" "$install_dir"
    if [[ "$admin_result" == ready ]]; then
      printf 'Kredensial masuk Panel Operator tersimpan di %s (akses root).\n' "$admin_file"
    fi
    if [[ "$site" == :80 && "$bind" == 0.0.0.0 ]]; then
      printf 'Akses publik: gunakan alamat IPv4 publik VPS dengan port %s.\n' "$current_port"
    fi
    exit 0
  fi
  sleep 2
done
fail "Health check gagal di $url/healthz. Periksa status container dan log Caddy. Untuk HTTPS, periksa DNS dan port 80/443."
