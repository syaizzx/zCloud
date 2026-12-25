#!/bin/sh
set -eu

if [ -S "$ZCLOUD_AGENT_SOCKET" ]; then
  rm -- "$ZCLOUD_AGENT_SOCKET"
fi

exec node engine/agent.mjs
