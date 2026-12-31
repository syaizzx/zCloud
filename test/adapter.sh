#!/usr/bin/env bash
# Build only synthetic adapters with no operator files, tags or customer mounts.
set -Eeuo pipefail
umask 077
cd "$(dirname "$0")/.."
tmp=$(mktemp -d)
trap 'rm -rf -- "$tmp"' EXIT
mkdir "$tmp"/{bot,infra,runtime}
cp .dockerignore "$tmp/"
cp runtime/{Dockerfile.whatsapp,package.json,package-lock.json,*.mjs} "$tmp/runtime/"
cp infra/prepare-runtime.sh "$tmp/infra/"
printf '{"name":"fixture","version":"1.0.0"}\n' >"$tmp/bot/package.json"
printf '{"name":"fixture","lockfileVersion":3,"packages":{"":{"name":"fixture","version":"1.0.0"}}}\n' >"$tmp/bot/package-lock.json"
printf 'console.log("Synthetic bot loaded"); export async function onMessage() {}\n' > "$tmp/bot/index.mjs"
reject() {
  if bash "$tmp/infra/prepare-runtime.sh" >"$tmp/result" 2>"$tmp/failure"; then exit 1; fi
  grep -Fq "$1" "$tmp/failure"
  [[ ! -s "$tmp/result" ]]
}
reject 'Siapkan bot/baileys.mjs'
printf 'export const makeWASocket = false;\n' >"$tmp/bot/baileys.mjs"
reject 'Validasi gagal'
sed 's/export const Browsers = .*/export const Browsers = {};/' test/fixtures/baileys.mjs >"$tmp/bot/baileys.mjs"
reject 'Validasi gagal'
cp test/fixtures/baileys.mjs "$tmp/bot/"
image=$(bash "$tmp/infra/prepare-runtime.sh")
[[ $image =~ ^sha256:[0-9a-f]{64}$ ]]
[[ $(docker image inspect --format '{{.Id}}' "$image") == "$image" ]]
printf 'export const onMessage = false;\n' >"$tmp/bot/index.mjs"
reject 'Validasi gagal'
echo 'PASS adapter and handler export checks in isolated Docker images'
