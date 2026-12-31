#!/usr/bin/env bash
# stdout contains only the verified image ID. Never replace a working tag here.
set -Eeuo pipefail
cd "$(dirname "$0")/.."
[[ -s bot/baileys.mjs ]] || { echo 'Siapkan bot/baileys.mjs atau gunakan --panel-only.' >&2; exit 1; }
image=$(docker build -q -f runtime/Dockerfile.whatsapp .)
[[ $image =~ ^sha256:[a-f0-9]{64}$ ]] || exit 1
name="zcloud-check-$(od -An -N12 -tx1 /dev/urandom | tr -d ' \n')"
if ! result=$(timeout -k 5 45 docker run --rm --name "$name" --network none --read-only --cap-drop ALL \
    --security-opt no-new-privileges --memory 256m --pids-limit 48 --log-driver none \
    --user 1000:1000 -i "$image" node --input-type=module - <runtime/check-adapter.mjs 2>/dev/null | tail -n 1) ||
    [[ "$result" != zcloud-adapter-ok ]]; then
  docker rm -f "$name" >/dev/null 2>&1 || :
  echo 'Validasi gagal. Periksa ekspor bot/baileys.mjs dan onMessage di bot/index.mjs.' >&2
  exit 1
fi
printf '%s\n' "$image"
