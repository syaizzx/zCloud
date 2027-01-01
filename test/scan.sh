#!/usr/bin/env bash
# Linux x86_64, from a complete checkout on a disposable runner.
set -Eeuo pipefail
cd "$(dirname "$0")/.."
[[ $(uname -sm) == "Linux x86_64" ]]
work=$(mktemp -d "${TMPDIR:-/var/tmp}/zcscan.XXXXXXXX")
export TMPDIR="$work"
tags=()
cleanup() {
  if (( ${#tags[@]} )); then docker image rm "${tags[@]}" >/dev/null || true; fi
  rm -rf -- "$work"
}
trap cleanup EXIT

download() {
  local name=$1 checksum=$2 url=$3
  curl --proto '=https' --proto-redir '=https' --retry 3 -fsSL "$url" -o "$work/archive"
  echo "$checksum  $work/archive" | sha256sum --check --status
  tar -xzf "$work/archive" -C "$work" "$name"
}

# Never include local .env files, sessions, backups or the operator's adapter.
mkdir "$work/src"
git ls-files -z | tar --null --no-recursion -T - -cf - | tar -xf - -C "$work/src"
case ${1:-} in
  secrets)
    [[ $(git rev-parse --is-shallow-repository) == false ]] || { echo 'Full history required'; exit 1; }
    download gitleaks 551f6fc83ea457d62a0d98237cbad105af8d557003051f41f3e7ca7b3f2470eb \
      https://github.com/gitleaks/gitleaks/releases/download/v8.30.1/gitleaks_8.30.1_linux_x64.tar.gz
    "$work/gitleaks" git --redact=100 --no-banner --log-opts=--all .
    "$work/gitleaks" dir --redact=100 --no-banner "$work/src"
    exit 0 ;;
  images) ;;
  *) echo 'Use test/scan.sh secrets or test/scan.sh images' >&2; exit 2 ;;
esac

download trivy c9504e6ff8184b91e8e7266c84ad8538f76347f1e5488e07cb083855883cd9a6 \
  https://github.com/aquasecurity/trivy/releases/download/v0.77.0/trivy_0.77.0_Linux-64bit.tar.gz
export TRIVY_CACHE_DIR="${TRIVY_CACHE_DIR:-$work/cache}"
"$work/trivy" image --download-db-only --no-progress
prefix="zcscan-$(openssl rand -hex 8)"
failed=0
scan() {
  local label=$1 image=$2
  echo "Scanning $label"
  docker image save "$image" > "$work/image.tar"
  "$work/trivy" image --input "$work/image.tar" --scanners vuln --skip-db-update --skip-java-db-update \
    --offline-scan --no-progress --severity HIGH,CRITICAL --format json --output "$work/report.json"
  rm "$work/image.tar"
  python3 test/image-report.py "$label" "$work/report.json" || failed=1
}
build() {
  local label=$1 file=$2 context=${3:-.} image="$prefix:$1"
  tags+=("$image")
  docker build -q -t "$image" -f "$work/src/$file" "$work/src/$context"
  scan "$label" "$image"
}
export POSTGRES_PASSWORD=fixture
compose=(docker compose -p "$prefix" --env-file /dev/null -f "$work/src/compose.yml")
for service in agent api web postgres proxy; do
  image="$prefix-$service"
  tags+=("$image")
  "${compose[@]}" build "$service"
  scan "${service/proxy/caddy}" "$image"
done
cp test/fixtures/baileys.mjs "$work/src/bot/baileys.mjs"
build whatsapp runtime/Dockerfile.whatsapp
build smoke runtime/Dockerfile.smoke
build quota engine/Dockerfile.quota engine
exit "$failed"
