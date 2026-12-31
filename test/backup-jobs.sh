#!/usr/bin/env bash
# Run only with the fresh synthetic fixture produced by test/backup-worker.sh.
set -Eeuo pipefail
(( EUID == 0 ))
umask 077
cd "$(dirname "$0")/.."
fixture=$(realpath -- "$1")
test -f "$fixture/identity"
test -f "$fixture/snapshot/COMPLETE"
root=$(mktemp -d)
image="zcarchive$(openssl rand -hex 8):qa"
container=''
cleanup() {
  if [[ -n $container ]]; then docker rm -f "$container" >/dev/null; fi
  docker image rm "$image" >/dev/null 2>&1 || :
  rm -rf -- "$root"
}
trap cleanup EXIT
# Only stdin/stdout via docker exec. No published ports or access to an SSH service on the VPS.
docker build -q -t "$image" - >/dev/null <<'IMAGE'
FROM node:24.13.0-alpine
RUN apk add --no-cache openssh-server openssh-sftp-server && adduser -D vault \
 && echo "vault:$(head -c 32 /dev/urandom | base64)" | chpasswd
IMAGE
container=$(docker run --rm -d --network none "$image" sleep 900)
ssh-keygen -q -t ed25519 -N '' -f "$root/client"
docker exec "$container" sh -ec '
  ssh-keygen -q -t ed25519 -N "" -f /etc/ssh/test_host_key
  cd /home/vault
  mkdir .ssh backups
  chown vault:vault .ssh backups
  chmod 700 .ssh backups
  printf "%s\n" "HostKey /etc/ssh/test_host_key" "UsePAM no" "PermitRootLogin no" \
    "PasswordAuthentication no" "AuthenticationMethods publickey" "DisableForwarding yes" \
    "Subsystem sftp internal-sftp" "ForceCommand internal-sftp" >/etc/ssh/test_config
'
docker exec -i "$container" sh -ec 'cat >/home/vault/.ssh/authorized_keys; chmod 644 /home/vault/.ssh/authorized_keys' < "$root/client.pub"
printf 'zcloud-archive ' > "$root/hosts"
docker exec "$container" cat /etc/ssh/test_host_key.pub >> "$root/hosts"
cat > "$root/config" <<CONFIG
Host zcloud-archive
    User vault
    IdentityFile $root/client
    IdentitiesOnly yes
    UserKnownHostsFile $root/hosts
    GlobalKnownHostsFile /dev/null
    ProxyCommand docker exec -i $container /usr/sbin/sshd -i -f /etc/ssh/test_config
CONFIG
cat > "$root/notify" <<'NOTIFY'
#!/bin/sh
printf '%s %s\n' "$1" "$2" >> events
NOTIFY
chmod 700 "$root/notify"
export ZCLOUD_BACKUP_DIR="$root/source" ZCLOUD_BACKUP_KEEP=2 ZCLOUD_BACKUP_MAX_HOURS=26
export ZCLOUD_BACKUP_NOTIFY="$root/notify" ZCLOUD_BACKUP_SSH_CONFIG="$root/config"
job() { python3 -IB infra/backup_jobs.py "$1"; }
check_age() {
  python3 -IB - "$root/source" "$1" <<'PY'
from pathlib import Path
import runpy, sys
backup = runpy.run_path("infra/doctor.py")["backup"]
assert backup(Path.cwd(), Path(sys.argv[1]), None)[0] == sys.argv[2]
PY
}
fail_job() { if job "$1" >"$root/output" 2>&1; then echo "Unexpected success: $1" >&2; exit 1; fi; }
pending=$root/source/pending
sent=$root/source/sent
mkdir -p "$pending" "$sent"
cp "$fixture/"*.tar.age "$root/original"
ZCLOUD_BACKUP_DEPLOYMENT="$root/not-installed" fail_job snapshot
test "$(cat "$root/source/events")" = 'snapshot deployment'
test -z "$(ls -A "$pending")"
: > "$root/source/events"
exec 8>"$root/source/sync.lock"
flock -n 8
fail_job sync
grep -q 'backup busy' "$root/output"
flock -u 8
ZCLOUD_BACKUP_NOTIFY="$root/missing-hook" fail_job sync
test ! -e "$root/source/sync.incident"
fail_job sync
fail_job sync
test "$(cat "$root/source/events")" = 'sync missing'
cp "$root/original" "$pending/zcloud-20000101T000000Z-00000001.tar.age"
mv "$root/hosts" "$root/known"
fail_job sync
test -f "$pending/zcloud-20000101T000000Z-00000001.tar.age"
test -z "$(ls -A "$sent")"
mv "$root/known" "$root/hosts"
fail_job sync
test "$(tail -1 "$root/source/events")" = 'sync stale'
test -z "$(ls -A "$pending")"
fail_job watch
test "$(tail -1 "$root/source/events")" = 'watch stale'
echo 'PASS: missing, alert deduplication, untrusted host, retained queue, retry and stale snapshot'
check_age FAIL
cp "$root/original" "$pending/zcloud-20000102T000000Z-00000002.tar.age"
cp "$fixture/"*.tar.age "$pending/"
touch "$sent/manual.tar.age" "$pending/other.partial"
check_age WARN
job sync
check_age OK
echo 'PASS doctor stale, pending and sent encrypted archives'
test "$(tail -1 "$root/source/events")" = 'sync recovered'
test -e "$sent/manual.tar.age"
test -e "$pending/other.partial"
test "$(find "$sent" -name 'zcloud-*.tar.age'|wc -l)" = 2
test "$(docker exec "$container" sh -c 'ls /home/vault/backups |wc -l')" = 3
latest=$(find "$sent" -name 'zcloud-*.tar.age' -printf '%f\n' | sort | tail -1)
cmp "$root/original" "$sent/$latest"
echo 'PASS: encrypted SFTP round trip, local retention, remote history and recovery alert'
export ZCLOUD_BACKUP_DIR="$root/recovery" ZCLOUD_BACKUP_IDENTITY="$fixture/identity"
fail_job watch
test "$(tail -1 "$root/recovery/events")" = 'watch verification-overdue'
age-keygen -o "$root/wrong" 2>/dev/null
ZCLOUD_BACKUP_IDENTITY="$root/wrong" fail_job verify
test ! -e "$root/recovery/last-verified"
job verify
job watch
test "$(tail -1 "$root/recovery/events")" = 'watch recovered'
touch -d '10 days ago' "$root/recovery/last-verified"
fail_job watch
test "$(tail -1 "$root/recovery/events")" = 'watch verification-overdue'
test -z "$(find "$root/recovery" -mindepth 1 -type d)"
docker exec "$container" sh -c 'echo bad >> "$1"' qa "/home/vault/backups/$latest"
fail_job verify
test "$(tail -1 "$root/recovery/events")" = 'verify remote-integrity'
fail_job watch
docker exec -i "$container" sh -c 'cat > "$1"' qa "/home/vault/backups/$latest" < "$root/original"
job verify
test "$(tail -1 "$root/recovery/events")" = 'verify recovered'
job watch
echo 'PASS: two PostgreSQL restores from SFTP, encrypted archive corruption rejected, staging cleaned'
