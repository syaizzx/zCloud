#!/usr/bin/env bash
set -Eeuo pipefail
umask 022

fail() { printf 'zCloud: %s\n' "$*" >&2; exit 1; }

usage() {
  cat <<'HELP'
Pemakaian: bash install.sh [--dir DIR] [--port PORT] [--public-ip] [--domain DOMAIN]

  --dir DIR        Folder deployment (default /opt/zcloud).
  --port PORT      Port HTTP (default 3000). Akses lokal secara default.
  --public-ip      Buka akses HTTP lewat IP VPS. Bisa dipakai bersama --port.
  --domain DOMAIN  Domain publik untuk HTTPS. Gunakan port 80 dan 443.
  --help           Tampilkan bantuan.

Installer memakai Docker Compose yang tersedia. Di Ubuntu 24.04, jalankan
dengan sudo untuk memasang Docker otomatis jika diperlukan. Untuk HTTPS,
arahkan DNS ke VPS dan buka 80/443 sebelum menjalankan installer.
HELP
}

source_dir=$(cd -- "$(dirname -- "$0")" && pwd -P)
install_dir=/opt/zcloud
domain=''
port=''
public_ip=false
while (($#)); do
  case "$1" in
    --dir|--port|--domain)
      (($# >= 2)) && [[ -n "$2" && "$2" != --* ]] || fail "Nilai untuk $1 diperlukan."
      case "$1" in
        --dir) install_dir=$2 ;;
        --port) port=$2 ;;
        --domain) domain=${2,,} ;;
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

docker info --format '{{.ServerVersion}}' >/dev/null || fail 'Docker Engine tidak dapat diakses. Pastikan daemon berjalan dan akun ini punya akses.'
docker compose version >/dev/null || fail 'Docker Compose v2 tidak tersedia.'

env_file="$install_dir/.env"
if [[ -f "$env_file" ]]; then
  site=$(sed -n 's/^ZCLOUD_SITE=//p' "$env_file")
  current_port=$(sed -n 's/^ZCLOUD_HTTP_PORT=//p' "$env_file")
  bind=$(sed -n 's/^ZCLOUD_BIND=//p' "$env_file")
  if [[ -n "$domain" && "$domain" != "$site" ]] || [[ -n "$port" && "$port" != "$current_port" ]]; then
    fail "Konfigurasi sudah tersimpan di $env_file. Pilih nilai yang sama untuk menjalankan ulang installer."
  fi
  if "$public_ip"; then
    [[ "$site" == :80 ]] || fail '--public-ip hanya berlaku untuk instalasi HTTP.'
    if [[ "$bind" != 0.0.0.0 ]]; then
      bind=0.0.0.0
      config=$(mktemp "$install_dir/.env.XXXXXX")
      sed '/^ZCLOUD_BIND=/d' "$env_file" > "$config"
      printf 'ZCLOUD_BIND=%s\n' "$bind" >> "$config"
      mv -- "$config" "$env_file"
    fi
  fi
else
  site=:80
  bind=127.0.0.1
  current_port=${port:-3000}
  if "$public_ip"; then bind=0.0.0.0; fi
  if [[ -n "$domain" ]]; then
    site=$domain
    bind=0.0.0.0
    current_port=80
  fi
  config=$(mktemp "$install_dir/.env.XXXXXX")
  printf 'ZCLOUD_SITE=%s\nZCLOUD_BIND=%s\nZCLOUD_HTTP_PORT=%s\n' "$site" "$bind" "$current_port" > "$config"
  touch "$install_dir/.zcloud-install"
  mv -- "$config" "$env_file"
fi

if ! grep -q '^POSTGRES_PASSWORD=' "$env_file"; then
  pg_password=$(od -An -N24 -tx1 /dev/urandom | tr -d ' \n')
  config=$(mktemp "$install_dir/.env.XXXXXX")
  cat "$env_file" > "$config"
  printf 'POSTGRES_DB=zcloud\nPOSTGRES_USER=zcloud\nPOSTGRES_PASSWORD=%s\n' "$pg_password" >> "$config"
  chmod 0600 "$config"
  mv -- "$config" "$env_file"
fi

if [[ "$source_dir" != "$install_dir" ]]; then
  install -m 0644 "$source_dir"/{Dockerfile,.dockerignore,compose.yml,compose.https.yml,package.json,server.mjs} "$install_dir/"
  install -d "$install_dir/lib" "$install_dir/prisma" "$install_dir/web"
  install -m 0644 "$source_dir"/lib/*.mjs "$install_dir/lib/"
  install -m 0644 "$source_dir"/prisma/{schema.prisma,seed.mjs} "$install_dir/prisma/"
  install -m 0644 "$source_dir"/web/{index.html,account.html,dashboard.html,billing.html,style.css,app.css,landing.js,account.js,dashboard.js,billing.js,plans.mjs} "$install_dir/web/"
  install -D -m 0644 "$source_dir/infra/Caddyfile" "$install_dir/infra/Caddyfile"
fi

cd -- "$install_dir"
# Parameter deployment dibaca dari file yang dibuat installer.
unset ZCLOUD_SITE ZCLOUD_BIND ZCLOUD_HTTP_PORT POSTGRES_DB POSTGRES_USER POSTGRES_PASSWORD
compose=(docker compose --env-file "$env_file" -f compose.yml)
curl_args=()
if [[ "$site" == :80 ]]; then
  url="http://127.0.0.1:$current_port"
else
  compose+=(-f compose.https.yml)
  url="https://$site"
  curl_args+=(--resolve "$site:443:127.0.0.1")
fi

"${compose[@]}" up --build -d --wait --wait-timeout 60 postgres
"${compose[@]}" run --rm --no-deps --entrypoint sh web -c "npx prisma db push --skip-generate && node prisma/seed.mjs"
"${compose[@]}" up --build -d --wait --wait-timeout 60
for ((attempt=1; attempt<=20; attempt++)); do
  if result=$(curl -fsS --noproxy '*' --connect-timeout 2 --max-time 3 "${curl_args[@]}" "$url/healthz" 2>/dev/null) &&
      [[ "$result" == *'"service":"zcloud-web"'* ]]; then
    printf '\nzCloud berjalan di %s\nFolder deployment: %s\n' "$url" "$install_dir"
    if [[ "$site" == :80 && "$bind" == 0.0.0.0 ]]; then
      printf 'Akses publik: gunakan alamat IPv4 publik VPS dengan port %s.\n' "$current_port"
    fi
    exit 0
  fi
  sleep 2
done
fail "Health check gagal di $url/healthz. Periksa status container dan log Caddy. Untuk HTTPS, periksa DNS dan port 80/443."
