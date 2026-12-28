#!/usr/bin/env bash
set -Eeuo pipefail
scope=${1:-}
[[ "$scope" =~ ^[a-f0-9]{32}$ ]] || { echo 'Scope node zCloud tidak valid.' >&2; exit 1; }

rules() {
  local firewall=$1 parent=$2 child=$3 bridge
  shift 3
  "$firewall" -w -S "$parent" >/dev/null
  "$firewall" -w -N "$child" 2>/dev/null || "$firewall" -w -S "$child" >/dev/null
  for bridge in zcb+ "${legacy[@]}"; do
    if [[ "$parent" == INPUT ]]; then
      add_rule "$firewall" "$child" -i "$bridge" -j DROP
    elif [[ "$firewall" == ip6tables ]]; then
      add_rule "$firewall" "$child" -i "$bridge" -j DROP
    else
      for destination in "$@"; do
        add_rule "$firewall" "$child" -i "$bridge" -d "$destination" -j DROP
      done
    fi
  done
  if ! "$firewall" -w -C "$parent" -j "$child" 2>/dev/null; then
    "$firewall" -w -I "$parent" 1 -j "$child"
  fi
}

add_rule() {
  local firewall=$1 chain=$2
  shift 2
  if ! "$firewall" -w -C "$chain" "$@" 2>/dev/null; then
    "$firewall" -w -A "$chain" "$@"
  fi
}

legacy=()
network_ids=$(docker network ls --filter "label=io.zcloud.node=$scope" --format '{{.ID}}')
while IFS= read -r id; do
  [[ -n "$id" ]] || continue
  [[ "$id" =~ ^[a-f0-9]{12}$ ]] || exit 1
  bridge=$(docker network inspect --format '{{index .Options "com.docker.network.bridge.name"}}' "$id")
  if [[ -z "$bridge" || "$bridge" == '<no value>' ]]; then bridge="br-$id"; fi
  [[ "$bridge" =~ ^(br-[a-f0-9]{12}|zcb[a-f0-9]{12})$ ]] || { echo "Nama bridge tidak dikenali: $bridge" >&2; exit 1; }
  if [[ "$bridge" == br-* ]]; then legacy+=("$bridge"); fi
done <<< "$network_ids"

rules iptables DOCKER-USER ZCLOUD-EGRESS 0.0.0.0/8 10.0.0.0/8 100.64.0.0/10 127.0.0.0/8 \
  169.254.0.0/16 172.16.0.0/12 192.0.0.0/24 192.168.0.0/16 198.18.0.0/15 224.0.0.0/4 240.0.0.0/4
rules iptables INPUT ZCLOUD-HOST
if [[ -r /proc/net/if_inet6 ]] && grep -q . /proc/net/if_inet6; then
  rules ip6tables FORWARD ZCLOUD-EGRESS6
  rules ip6tables INPUT ZCLOUD-HOST6
fi
