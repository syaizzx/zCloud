#!/usr/bin/env bash
set -Eeuo pipefail
umask 022

fail() { printf 'zCloud: %s\n' "$*" >&2; exit 1; }

usage() {
  cat <<'HELP'
Pemakaian: bash install.sh [--panel-only|--demo|--whatsapp] [--dir DIR] [--port PORT] [--public-ip] [--domain DOMAIN] [--midtrans-key-file FILE] [--non-interactive]

  --panel-only    Panel tanpa agent, XFS, penjualan atau koneksi WhatsApp.
  --demo          Panel lokal terpisah pada port 3100, untuk folder baru.
  --whatsapp      Validasi adapter dan aktifkan hosting, termasuk dari mode panel.
  --dir DIR        Folder deployment (default /opt/zcloud).
  --port PORT      Port HTTP (default 3000). Akses lokal secara default.
  --public-ip      Buka akses HTTP lewat IP VPS. Bisa dipakai bersama --port.
  --domain DOMAIN  Domain publik untuk HTTPS. Gunakan port 80 dan 443.
  --midtrans-key-file FILE  Baca Server Key Midtrans dari file privat (opsional).
  --non-interactive        Gunakan opsi dan nilai bawaan tanpa prompt.
  --activate-restore --source-offline  Aktifkan hasil restore setelah node asal diisolasi.
  --help           Tampilkan bantuan.

Jalankan dengan sudo di Ubuntu 24.04. Installer menyiapkan Docker, web,
database, akun operator, agent, dan image WhatsApp. Terminal akan meminta
mode akses dan kredensial operator pada instalasi pertama. Untuk HTTPS,
arahkan DNS ke VPS dan buka 80/443 sebelum menjalankan installer.
HELP
}

source_dir=$(cd -- "$(dirname -- "$0")" && pwd -P)
install_dir=/opt/zcloud
mode=''
explicit_dir=false
domain=''
port=''
public_ip=false
local_access=false
midtrans_file=''
non_interactive=false
activate_restore=false
source_offline=false
while (($#)); do
  case "$1" in
    --dir|--port|--domain|--midtrans-key-file)
      (($# >= 2)) && [[ -n "$2" && "$2" != --* ]] || fail "Nilai untuk $1 diperlukan."
      case "$1" in
        --dir) install_dir=$2; explicit_dir=true ;;
        --port) port=$2 ;;
        --domain) domain=${2,,} ;;
        --midtrans-key-file) midtrans_file=$2 ;;
      esac
      shift 2
      ;;
    --panel-only|--demo|--whatsapp)
      [[ -z "$mode" ]] || fail 'Pilih satu mode instalasi.'
      mode=${1#--}
      if [[ $mode == panel-only ]]; then mode=panel; fi
      shift ;;
    --activate-restore) activate_restore=true; shift ;;
    --source-offline) source_offline=true; shift ;;
    --public-ip) public_ip=true; shift ;;
    --non-interactive) non_interactive=true; shift ;;
    --help|-h) usage; exit 0 ;;
    *) fail "Opsi tidak dikenal: $1" ;;
  esac
done

valid_domain() {
  local pattern='^([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]([a-z0-9-]{0,61}[a-z0-9])?$'
  [[ ${#1} -le 253 && "$1" =~ $pattern ]]
}

valid_port() {
  [[ "$1" =~ ^[1-9][0-9]{0,4}$ ]] && (($1 <= 65535))
}

if [[ -n "$domain" ]]; then
  [[ -z "$port" && "$public_ip" == false ]] || fail 'Pilih --domain atau mode HTTP dengan --port dan/atau --public-ip.'
  valid_domain "$domain" || fail 'Masukkan domain publik yang valid.'
elif [[ -n "$port" ]]; then
  valid_port "$port" || fail 'Port harus antara 1 dan 65535.'
fi

((EUID == 0)) || fail 'Jalankan dengan sudo agar installer dapat menyiapkan Docker dan agent.'
[[ -f "$source_dir/compose.yml" ]] || fail 'Jalankan installer dari checkout atau arsip repositori zCloud.'
if "$activate_restore"; then
  "$source_offline" || fail 'Isolasi node asal sebelum menggunakan --source-offline.'
  [[ -d "$install_dir" && -f "$install_dir/.restore-ready" ]] || fail 'Hasil restore belum siap.'
elif "$source_offline"; then
  fail 'Gunakan --source-offline hanya bersama --activate-restore.'
fi
if [[ $mode == demo ]]; then
  [[ -z "$domain" && $public_ip == false && $activate_restore == false && -z "$midtrans_file" ]] ||
    fail 'Demo hanya untuk akses lokal tanpa integrasi pembayaran.'
  if ! "$explicit_dir"; then install_dir=$(mktemp -d /var/tmp/zcloud-demo-XXXXXXXX); fi
  port=${port:-3100}
  non_interactive=true
  unset ZCLOUD_AUTH_ENCRYPTION_KEY NODE_ENV COMPOSE_PATH_SEPARATOR
  unset ZCLOUD_SMTP_URL ZCLOUD_MAIL_FROM ZCLOUD_REQUIRE_VERIFIED_EMAIL ZCLOUD_EXPIRED_RETENTION_DAYS
  unset ZCLOUD_OAUTH_{GITHUB,GOOGLE,DISCORD}_CLIENT_{ID,SECRET}
fi
mkdir -p -- "$install_dir" || fail "Tidak dapat menulis ke $install_dir. Gunakan sudo atau --dir."
install_dir=$(cd -- "$install_dir" && pwd -P)
command -v flock >/dev/null || fail 'Perintah flock diperlukan.'
exec 9>"$install_dir/.install.lock"
flock -n 9 || fail 'Instalasi lain sedang berjalan.'

[[ ! -e "$install_dir/.restore-incomplete" ]] || fail 'Restore belum lengkap. Jangan aktifkan deployment ini.'
if [[ -e "$install_dir/.restore-ready" ]]; then
  "$activate_restore" || fail 'Hasil restore perlu --activate-restore dan --source-offline.'
  [[ "$(stat -c %u:%a "$install_dir")" == 0:700 && ! -L "$install_dir/.restore-ready" &&
     -s "$install_dir/.engine/node.sqlite" && ! -L "$install_dir/.engine" && ! -L "$install_dir/.env" ]] ||
    fail 'Direktori atau database restore tidak valid.'
  expected_scope=$(<"$install_dir/.restore-ready")
  project=$(sed -n 's/^COMPOSE_PROJECT_NAME=//p' "$install_dir/.env")
  [[ "$expected_scope" =~ ^[a-f0-9]{32}$ && "$project" =~ ^zcrestore[a-f0-9]{20}$ ]] || fail 'Identitas restore tidak valid.'
  grep -Fxq "ZCLOUD_STATE_DIR=$install_dir/.engine" "$install_dir/.env" || fail 'Lokasi state restore berubah.'
  grep -Eq '^ZCLOUD_AUTH_ENCRYPTION_KEY=[a-fA-F0-9]{64}$' "$install_dir/.env" || fail 'Kunci panel restore tidak tersedia.'
  grep -Eq '^POSTGRES_PASSWORD=.+' "$install_dir/.env" || fail 'Konfigurasi PostgreSQL restore tidak tersedia.'
  unset DOCKER_CONTEXT COMPOSE_FILE COMPOSE_PROJECT_NAME ZCLOUD_STATE_DIR POSTGRES_USER POSTGRES_DB POSTGRES_PASSWORD ZCLOUD_AUTH_ENCRYPTION_KEY
  export DOCKER_HOST=unix:///var/run/docker.sock
  db_owner=$(docker volume inspect --format '{{index .Labels "com.docker.compose.project"}}' "${project}_pg_data")
  [[ "$db_owner" == "$project" ]] || fail 'Volume PostgreSQL restore tidak sesuai.'
  active=$(docker ps -q --filter "label=com.docker.compose.project=$project")
  bots=$(docker ps -aq --filter "label=io.zcloud.node=$expected_scope")
  [[ -z "$active" && -z "$bots" ]] || fail 'Layanan restore atau bot dengan scope yang sama sudah ada.'
elif "$activate_restore"; then
  fail 'Hasil restore belum siap.'
elif [[ "$source_dir" != "$install_dir" && ! -f "$install_dir/.zcloud-install" ]]; then
  existing=$(find "$install_dir" -mindepth 1 -maxdepth 1 ! -name .install.lock -print -quit)
  [[ -z "$existing" ]] || fail "Folder $install_dir sudah berisi file. Pilih folder deployment lain."
fi

env_file="$install_dir/.env"
previous=whatsapp
if [[ -f "$env_file" ]]; then
  if grep -qx 'ZCLOUD_MODE=panel' "$env_file"; then previous=panel; fi
  if grep -qx 'ZCLOUD_MODE=demo' "$env_file"; then fail 'Gunakan folder baru untuk demo.'; fi
fi
mode=${mode:-$previous}
if [[ $mode == whatsapp ]]; then
  [[ -s "$source_dir/bot/baileys.mjs" ]] || fail 'Siapkan bot/baileys.mjs atau gunakan --panel-only untuk instalasi panel baru.'
else
  [[ $activate_restore == false && -z "$midtrans_file" ]] || fail 'Restore dan pembayaran memerlukan mode WhatsApp.'
  if [[ -f "$env_file" || -e "$install_dir/.zcloud-install" ]]; then
    [[ $mode == panel && $previous == panel ]] || fail 'Gunakan folder baru. Hosting aktif tidak dapat diganti dengan panel atau demo.'
  fi
  [[ "$install_dir" != "$source_dir" ]] || fail 'Gunakan folder deployment terpisah.'
fi
unset COMPOSE_FILE COMPOSE_PROJECT_NAME COMPOSE_PROFILES ZCLOUD_MODE ZCLOUD_WHATSAPP_IMAGE_ID
admin_file="$install_dir/admin.credentials"
pending_admin="$install_dir/.zcloud-admin-setup"
admin_email=''
admin_password=''

prompt_access() {
  local mode input default_mode=1
  if [[ -f "$env_file" ]]; then
    default_mode=0
    printf '  0) Pakai pengaturan akses sebelumnya\n'
  fi
  printf '  1) Lokal — HTTP loopback, termasuk panel\n'
  printf '  2) Domain publik — HTTPS, termasuk panel\n'
  printf '  3) IPv4 publik — landing page HTTP\n'
  while true; do
    read -r -p "Pilih mode akses [$default_mode]: " mode || fail 'Pengaturan dibatalkan.'
    case "${mode:-$default_mode}" in
      0) if [[ "$default_mode" == 0 ]]; then return; fi ;;
      1) local_access=true; break ;;
      2)
        while true; do
          read -r -p 'Domain publik (contoh panel.example.com): ' input || fail 'Pengaturan dibatalkan.'
          if valid_domain "${input,,}"; then break; fi
          printf 'Masukkan nama domain tanpa https:// atau path.\n'
        done
        domain=${input,,}
        printf 'Pastikan DNS mengarah ke VPS dan port 80/443 terbuka.\n'
        return
        ;;
      3) public_ip=true; break ;;
    esac
    printf 'Pilih salah satu mode yang tersedia.\n'
  done
  while true; do
    read -r -p 'Port HTTP [3000]: ' input || fail 'Pengaturan dibatalkan.'
    port=${input:-3000}
    if valid_port "$port"; then return; fi
    printf 'Port harus antara 1 dan 65535.\n'
  done
}

prompt_admin() {
  local confirmation email_pattern='^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$'
  set +x
  printf '\nBuat akun Panel Admin\n'
  while true; do
    read -r -p 'Email admin: ' admin_email || fail 'Pengaturan dibatalkan.'
    if [[ ${#admin_email} -le 254 && "$admin_email" =~ $email_pattern ]]; then break; fi
    printf 'Masukkan alamat email yang valid.\n'
  done
  while true; do
    IFS= read -rs -p 'Kata sandi admin (12–128 karakter): ' admin_password || fail 'Pengaturan dibatalkan.'
    printf '\n'
    if ((${#admin_password} < 12 || ${#admin_password} > 128)); then
      printf 'Gunakan kata sandi 12–128 karakter.\n'
      continue
    fi
    IFS= read -rs -p 'Ulangi kata sandi: ' confirmation || fail 'Pengaturan dibatalkan.'
    printf '\n'
    if [[ "$admin_password" == "$confirmation" ]]; then return; fi
    printf 'Kata sandi tidak cocok. Coba lagi.\n'
  done
}

if ! "$non_interactive" && [[ -t 0 && -t 2 ]]; then
  if [[ ! -f "$env_file" ]] || ! grep -q '^POSTGRES_PASSWORD=.' "$env_file"; then
    printf '\nPengaturan awal zCloud\n'
    if [[ -z "$domain" && -z "$port" && "$public_ip" == false ]]; then prompt_access; fi
    if [[ ! -f "$admin_file" ]]; then prompt_admin; fi
  elif [[ -f "$pending_admin" && ! -f "$admin_file" ]]; then
    prompt_admin
  fi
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

if [[ $mode == whatsapp && -d /run/systemd/system ]] && ! docker info >/dev/null 2>&1 && systemctl list-unit-files docker.service --no-legend | grep -q '^docker.service'; then
  systemctl enable --now docker.service >/dev/null
fi
docker_host=${DOCKER_HOST:-$(docker context inspect --format '{{.Endpoints.docker.Host}}')}
[[ "$docker_host" == unix:///* && -S "${docker_host#unix://}" ]] ||
  fail 'Installer memerlukan Docker Engine lokal melalui soket Unix.'
docker_socket=${docker_host#unix://}
docker info --format '{{.ServerVersion}}' >/dev/null || fail 'Docker Engine tidak dapat diakses. Pastikan daemon berjalan dan akun ini punya akses.'
docker compose version >/dev/null || fail 'Docker Compose v2 tidak tersedia.'

if [[ $mode == whatsapp ]]; then
  runtime_id=$(bash "$source_dir/infra/prepare-runtime.sh") || fail 'Build atau validasi runtime gagal. Deployment lama dipertahankan.'
else
  POSTGRES_PASSWORD=check docker compose --env-file /dev/null -f "$source_dir/compose.yml" \
    -f "$source_dir/compose.panel.yml" config --quiet || fail 'Mode panel memerlukan Compose v2.24.4 atau lebih baru.'
fi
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
  if "$local_access"; then bind=127.0.0.1; fi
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

if [[ $mode == whatsapp ]]; then
  agent_dir="$install_dir/.agent"
  state_dir=${ZCLOUD_STATE_DIR:-}
  if [[ $previous == panel ]]; then
    state_dir="$install_dir/.engine"
  elif [[ -z "$state_dir" && -f "$env_file" ]]; then
    state_dir=$(sed -n 's/^ZCLOUD_STATE_DIR=//p' "$env_file")
  fi
  # Non-interactive root jobs may run without HOME. Preserve the legacy default.
  state_dir=${state_dir:-${XDG_STATE_HOME:-${HOME:-/root}/.local/state}/zcloud}
  if [[ "$state_dir" != /* ]]; then state_dir="$PWD/$state_dir"; fi
  install -d -m 0750 -o root -g 1000 "$agent_dir"
  if [[ ! -d "$state_dir" ]]; then install -d -m 0700 "$state_dir"; fi
fi

config=$(mktemp "$install_dir/.env.XXXXXX")
trap 'rm -f -- "$config"' EXIT
if [[ -f "$env_file" ]]; then
  sed '/^ZCLOUD_\(SITE\|BIND\|HTTP_PORT\|AUTH_ORIGIN\|MODE\|WHATSAPP_IMAGE_ID\|AGENT_DIR\|STATE_DIR\|DOCKER_SOCKET\)=/d' "$env_file" > "$config"
fi
if ! grep -q '^POSTGRES_PASSWORD=.' "$config"; then
  pg_password=$(od -An -N24 -tx1 /dev/urandom | tr -d ' \n')
  printf 'POSTGRES_PASSWORD=%s\n' "$pg_password" >> "$config"
fi
if ! grep -q '^ZCLOUD_AUTH_ENCRYPTION_KEY=.' "$config"; then
  printf 'ZCLOUD_AUTH_ENCRYPTION_KEY=%s\n' "$(od -An -N32 -tx1 /dev/urandom | tr -d ' \n')" >> "$config"
fi
printf 'ZCLOUD_SITE=%s\nZCLOUD_BIND=%s\nZCLOUD_HTTP_PORT=%s\nZCLOUD_AUTH_ORIGIN=%s\n'   "$site" "$bind" "$current_port" "$auth_origin" >> "$config"
printf 'ZCLOUD_MODE=%s\n' "$mode" >> "$config"
if [[ $previous == panel ]]; then sed -i '/^COMPOSE_FILE=/d' "$config"; fi
if [[ $mode == whatsapp ]]; then
  printf 'ZCLOUD_WHATSAPP_IMAGE_ID=%s\n' "$runtime_id" >> "$config"
  printf 'ZCLOUD_AGENT_DIR=%s\nZCLOUD_STATE_DIR=%s\nZCLOUD_DOCKER_SOCKET=%s\n' "$agent_dir" "$state_dir" "$docker_socket" >> "$config"
else
  if ! grep -q '^COMPOSE_PROJECT_NAME=' "$config"; then
    printf 'COMPOSE_PROJECT_NAME=zc%s%s\n' "$mode" "$(od -An -N10 -tx1 /dev/urandom | tr -d ' \n')" >> "$config"
  fi
  files=compose.yml:compose.panel.yml
  if [[ $mode == demo ]]; then files+=:compose.demo.yml; fi
  if [[ $site != :80 ]]; then files+=:compose.https.yml; fi
  printf 'COMPOSE_FILE=%s\n' "$files" >> "$config"
fi
if [[ -n "$midtrans_file" ]]; then
  sed -i '/^ZCLOUD_MIDTRANS_\(SERVER_KEY\|PRODUCTION\)=/d' "$config"
  printf 'ZCLOUD_MIDTRANS_SERVER_KEY=%s\nZCLOUD_MIDTRANS_PRODUCTION=%s\n' "$midtrans_key" "$midtrans_production" >> "$config"
  unset midtrans_key
fi
if [[ $mode == whatsapp ]]; then
  configured=$(sed -n 's/^ZCLOUD_XFS_STORAGE_DIR=//p' "$config")
  storage_dir=$(bash "$source_dir/infra/setup-storage.sh" "$install_dir" "$configured")
  budget=$(df -Pm "$storage_dir" | awk 'END {print int($2*0.9)}')
  [[ "$budget" =~ ^[1-9][0-9]*$ ]] || fail 'Kapasitas disk tidak terdeteksi.'
  sed -i '/^ZCLOUD_XFS_STORAGE_DIR=/d; /^ZCLOUD_STORAGE_BUDGET_MIB=/d' "$config"
  printf 'ZCLOUD_XFS_STORAGE_DIR=%s\nZCLOUD_STORAGE_BUDGET_MIB=%s\n' "$storage_dir" "$budget" >> "$config"
  unset ZCLOUD_XFS_STORAGE_DIR ZCLOUD_STORAGE_BUDGET_MIB
fi
if ! "$activate_restore"; then touch "$install_dir/.zcloud-install"; fi
if [[ -n "$admin_email" ]]; then touch "$pending_admin"; fi
mv -- "$config" "$env_file"
trap - EXIT

if [[ "$source_dir" != "$install_dir" ]]; then
  install -m 0644 "$source_dir"/{.dockerignore,compose.yml,compose.https.yml,compose.panel.yml,compose.demo.yml,package.json,pnpm-lock.yaml,pnpm-workspace.yaml,tsconfig.base.json} "$install_dir/"
  tar -C "$source_dir" --exclude=node_modules --exclude=.next --exclude=dist --exclude='.env*' -cf - apps packages engine |
    tar -C "$install_dir" -xf -
  install -D -m 0644 "$source_dir/infra/Caddyfile" "$install_dir/infra/Caddyfile"
  install -D -m 0755 "$source_dir/infra/egress.sh" "$install_dir/infra/egress.sh"
fi

cd -- "$source_dir"
if [[ $mode == whatsapp ]]; then docker tag "$runtime_id" zcloud-whatsapp:local; fi
if [[ $mode == whatsapp ]] && grep -q '^ZCLOUD_XFS_STORAGE_DIR=.' "$env_file"; then
  docker build --file engine/Dockerfile.quota --tag zcloud-quota:local engine
fi

cd -- "$install_dir"
unset ZCLOUD_SITE ZCLOUD_BIND ZCLOUD_HTTP_PORT ZCLOUD_AUTH_ORIGIN POSTGRES_DB POSTGRES_USER POSTGRES_PASSWORD
unset ZCLOUD_AGENT_DIR ZCLOUD_STATE_DIR ZCLOUD_DOCKER_SOCKET ZCLOUD_MIDTRANS_SERVER_KEY ZCLOUD_MIDTRANS_PRODUCTION
compose=(docker compose --env-file "$env_file" -f compose.yml)
if [[ $mode != whatsapp ]]; then compose+=(-f compose.panel.yml); fi
if [[ $mode == demo ]]; then compose+=(-f compose.demo.yml); fi
curl_args=()
if [[ "$site" == :80 ]]; then
  url="http://127.0.0.1:$current_port"
else
  compose+=(-f compose.https.yml)
  url="https://$site"
  curl_args+=(--resolve "$site:443:127.0.0.1")
fi

"${compose[@]}" build
if [[ $mode == whatsapp ]]; then
  if grep -q '^ZCLOUD_XFS_STORAGE_DIR=.' "$env_file"; then
    "${compose[@]}" run --rm --no-deps -T --entrypoint node agent engine/cli.mjs node check-storage
  fi
  if "$activate_restore"; then
    actual=$("${compose[@]}" run --rm --no-deps -T --entrypoint node agent --disable-warning=ExperimentalWarning engine/cli.mjs node verify-restore)
    [[ "$actual" == "$expected_scope" ]] || fail 'Scope restore tidak cocok.'
  else
    "${compose[@]}" run --rm --no-deps --entrypoint node agent engine/cli.mjs node bootstrap
  fi
  firewall_scope=$("${compose[@]}" run --rm --no-deps -T --entrypoint node agent --disable-warning=ExperimentalWarning engine/cli.mjs node scope)
  bash "$install_dir/infra/egress.sh" "$firewall_scope"
  if [[ -d /run/systemd/system ]]; then
    # Reapply after the Docker daemon reconstructs its chains.
    install -d -o root -g root -m 0755 /etc/zcloud
    install -o root -g root -m 0755 "$install_dir/infra/egress.sh" /etc/zcloud/egress.sh
    firewall_service="zcloud-egress-$firewall_scope.service"
    printf '[Unit]\nAfter=docker.service\nPartOf=docker.service\n[Service]\nType=oneshot\nRemainAfterExit=yes\nExecStart=/bin/bash /etc/zcloud/egress.sh %s\n[Install]\nWantedBy=docker.service\n' \
      "$firewall_scope" > "/etc/systemd/system/$firewall_service"
    systemctl daemon-reload
    systemctl enable "$firewall_service" >/dev/null
  fi
fi
"${compose[@]}" up -d --wait --wait-timeout 90 postgres
if "$activate_restore"; then
  "${compose[@]}" run --rm --no-deps -T --entrypoint sh api -c 'pnpm db:migrate'
  admin_result=existing
  "${compose[@]}" run --rm --no-deps -T --entrypoint node agent engine/cli.mjs reconcile >/dev/null
else
  "${compose[@]}" run --rm --no-deps --entrypoint sh api -c 'pnpm db:migrate && pnpm db:seed'
  fresh_credentials=false
  if [[ -n "$admin_email" ]]; then
    admin_result=$(printf '%s\n%s\n' "$admin_email" "$admin_password" |
      "${compose[@]}" run --rm --no-deps -T --entrypoint node api apps/api/dist/bootstrap-admin.js)
    unset admin_password
  else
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
  fi
  case "$admin_result" in
    ready) ;;
    existing)
      if "$fresh_credentials"; then rm -- "$admin_file"; fi
      ;;
    *) fail 'Installer tidak dapat memverifikasi hasil pembuatan akun operator.' ;;
  esac
  if [[ -f "$pending_admin" ]]; then rm -- "$pending_admin"; fi

fi
"${compose[@]}" up -d --wait --wait-timeout 90
if "$activate_restore"; then
  mv -- "$install_dir/.restore-ready" "$install_dir/.zcloud-install"
elif [[ $mode == whatsapp ]]; then
  "${compose[@]}" exec -T agent node engine/cli.mjs runtime rollout
fi
for ((attempt=1; attempt<=20; attempt++)); do
  failed_check=/healthz
  if result=$(curl -fsS --noproxy '*' --connect-timeout 2 --max-time 3 "${curl_args[@]}" "$url/healthz" 2>/dev/null) &&
      [[ "$result" == *'"service":"zcloud-api"'* ]]; then
    # Exercise the full page through Caddy once at startup, outside the periodic probes.
    failed_check=/
    if ! status=$(curl -fsS --noproxy '*' --connect-timeout 2 --max-time 15 "${curl_args[@]}" \
        -o /dev/null -w '%{http_code}' "$url/" 2>/dev/null) || [[ "$status" != 200 ]]; then
      sleep 2
      continue
    fi
    printf '\nzCloud berjalan di %s\nFolder deployment: %s\n' "$url" "$install_dir"
    if [[ $mode != whatsapp ]]; then printf 'Mode %s. Layanan WhatsApp, trial dan pembelian belum aktif.\n' "$mode"; fi
    if [[ "$admin_result" == ready && -n "$admin_email" && -n "$auth_origin" ]]; then
      printf 'Masuk melalui %s/masuk dengan email operator %s.\n' "$url" "${admin_email,,}"
    elif [[ "$admin_result" == ready && -f "$admin_file" ]]; then
      printf 'Kredensial masuk Panel Admin tersimpan di %s (akses root).\n' "$admin_file"
    elif [[ "$admin_result" == existing && -n "$admin_email" ]]; then
      printf 'Akun operator yang sudah ada tetap digunakan.\n'
    fi
    if [[ -n "$auth_origin" ]]; then
      printf 'Operator baru diarahkan ke /aktivasi-operator setelah login awal. Buat token dari folder deployment.\n  sudo docker compose exec -T api node apps/api/dist/admin-enrollment.js admin@contoh.com\nGanti alamat contoh dengan email operator Anda. Setelah 2FA aktif, masuk kembali untuk membuka panel admin.\n'
    fi
    if [[ "$site" == :80 && "$bind" == 0.0.0.0 ]]; then
      printf 'Akses IPv4 publik di port %s menampilkan landing page. Gunakan domain HTTPS untuk masuk ke panel.\n' "$current_port"
    fi
    exit 0
  fi
  sleep 2
done
fail "Health check gagal di $url$failed_check. Periksa status container dan log Caddy. Untuk HTTPS, periksa DNS dan port 80/443."
