#!/usr/bin/env bash
# Exit before any firewall operation if the namespace didn't change.
set -Eeuo pipefail
cd "$(dirname "$0")/.."
unshare --net -- bash -seu -- "$(readlink /proc/self/ns/net)" <<'NETNS'
[[ $1 != "$(readlink /proc/self/ns/net)" ]]
# Only stand in for Docker bridge discovery. Run the actual installer rules.
docker() { [[ $1 == network && $2 == ls ]]; }
export -f docker
ip link set dev lo up
iptables -N DOCKER-USER
iptables -A FORWARD -j DOCKER-USER
bash infra/egress.sh 00000000000000000000000000000000
python3 -IB - <<'PY'
from pathlib import Path
import runpy
import subprocess

firewall = runpy.run_path("infra/doctor.py")["firewall"]
assert firewall()
print("PASS doctor IPv4")
if Path("/proc/net/if_inet6").exists() and Path("/proc/net/if_inet6").read_text().strip():
    assert firewall(True)
    print("PASS doctor IPv6")
subprocess.run(["iptables", "-D", "ZCLOUD-HOST", "-i", "zcb+", "-j", "DROP"], check=True)
assert not firewall()
print("PASS doctor missing rule")
PY
NETNS
