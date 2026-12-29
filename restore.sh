#!/usr/bin/env bash
set -euo pipefail
umask 077
exec python3 -I "$(dirname -- "$0")/infra/restore.py" "$@"
