#!/usr/bin/env bash
# Disposable Ubuntu runner only. Use a fresh, file-backed XFS pool.
set -Eeuo pipefail
(( EUID == 0 ))
umask 077
cd "$(dirname "$0")/.."
repo=$PWD
root=$(mktemp -d /var/tmp/zcloud-recovery-XXXXXXXX)
target="$root/deployment"
pool="$root/storage"
scope=''
project=''
cleanup() {
  set +e
  if [[ -f $target/.env ]]; then
    project=$(sed -n 's/^COMPOSE_PROJECT_NAME=//p' "$target/.env")
    if [[ $project =~ ^zcrestore[a-f0-9]{20}$ ]]; then
      docker compose --env-file "$target/.env" -p "$project" -f "$repo/compose.yml" down --volumes --rmi local
    fi
  fi
  if [[ $scope =~ ^[0-9a-f]{32}$ && -f $pool/.zcloud-node-scope && $(cat "$pool/.zcloud-node-scope") == "$scope" ]]; then
    docker ps -aq --filter "label=io.zcloud.node=$scope" | xargs -r docker container rm --force
    docker network ls -q --filter "label=io.zcloud.node=$scope" | xargs -r docker network rm
    docker volume ls -q --filter "label=io.zcloud.node=$scope" | xargs -r docker volume rm
  fi
  if mountpoint -q "$pool"; then umount "$pool" || return 1; fi
  rm -rf -- "$root"
}
trap cleanup EXIT
bash test/backup-worker.sh --save-fixture "$root/data"
bash test/backup-jobs.sh "$root/data"
mkdir "$pool" "$root/checkout"
fallocate -l 1536M "$root/test.xfs"
mkfs.xfs -K "$root/test.xfs" >/dev/null
mount -t xfs -o loop,prjquota,nodev,nosuid,noexec "$root/test.xfs" "$pool"
python3 -IB - "$pool" <<'PY'
import runpy, sys
xfs = runpy.run_path("infra/doctor.py")["xfs"]
assert xfs({"ZCLOUD_XFS_STORAGE_DIR": sys.argv[1]})
print("PASS doctor XFS")
PY
tar --exclude=node_modules --exclude='*.env*' --exclude=baileys.mjs -cf - \
  .dockerignore compose.yml engine runtime infra install.sh restore.sh bot/{package.json,package-lock.json,index.mjs} |
  tar -C "$root/checkout" -xf -
cp test/fixtures/baileys.mjs "$root/checkout/bot/baileys.mjs"
cd "$root"
scope=$(cat data/snapshot/node-scope.txt)
[[ $scope =~ ^[a-f0-9]{32}$ ]]
volume=$(cat data/snapshot/volumes.txt)
# Simulate a foreign engine with a new scope to isolate resources even on retries.
python3 - "$scope" <<'PY'
import pathlib, secrets, sqlite3, sys
p = pathlib.Path('data/snapshot')
old = sys.argv[1]
scope = secrets.token_hex(16)
with sqlite3.connect(p/'node.sqlite') as db:
    db.execute("UPDATE node SET engine_id='foreign-qa-engine', scope=?", (scope,))
    db.execute("INSERT INTO storage_projects(id,instance_id) SELECT 17,id FROM instances")
    db.execute("UPDATE instances SET storage_project=17,storage_mib=8")
db.close()
(p/'node-scope.txt').write_text(scope+'\n')
name = (p/'volumes.txt').read_text().strip()
new = name.replace(old,scope)
(p/'volumes'/f'{name}.tar.gz').rename(p/'volumes'/f'{new}.tar.gz')
(p/'volumes.txt').write_text(new+'\n')
PY
scope=$(cat data/snapshot/node-scope.txt)
volume=$(cat data/snapshot/volumes.txt)
(cd data/snapshot && sha256sum FORMAT .env node-scope.txt postgres.dump node.sqlite volumes.txt volumes/*.tar.gz > SHA256SUMS)
tar -C data/snapshot -cf - . | age -r "$(age-keygen -y data/identity)" > backup.age
recover() { bash checkout/restore.sh backup.age --identity data/identity --recover "$target" --storage "$pool"; }
touch "$pool/occupied"
if recover 2>errors; then exit 1; fi
test ! -e "$target"
grep -q 'Mount XFS harus kosong' errors
unlink "$pool/occupied"
# An undersized host must fail before the import creates a partial deployment.
cp -a data/snapshot undersized
python3 - <<'PY'
import sqlite3
with sqlite3.connect("undersized/node.sqlite") as db:
    db.execute("UPDATE node SET memory_mib = 2147483647")
db.close()
PY
(cd undersized && sha256sum FORMAT .env node-scope.txt postgres.dump node.sqlite volumes.txt volumes/*.tar.gz > SHA256SUMS)
tar -C undersized -cf - . | age -r "$(age-keygen -y data/identity)" > oversized.age
if bash checkout/restore.sh oversized.age --identity data/identity --recover "$target" --storage "$pool" 2>errors; then exit 1; fi
grep -q 'CPU atau RAM host pengganti' errors
test ! -e "$target"
recover
test -f "$target/.restore-ready"
mkdir "$root/incomplete"
touch "$root/incomplete/.restore-incomplete"
if bash checkout/install.sh --dir "$root/incomplete" --non-interactive 2>errors; then exit 1; fi
grep -q 'Restore belum lengkap' errors
if bash checkout/install.sh --dir "$target" --non-interactive 2>errors; then exit 1; fi
grep -q 'Hasil restore perlu' errors
if bash checkout/install.sh --dir "$target" --activate-restore --non-interactive 2>errors; then exit 1; fi
grep -q 'Isolasi node asal' errors

test ! -e "$target/.zcloud-install"
test "$(cat "$target/.restore-ready")" = "$scope"
test "$(stat -c %a "$target/.env")" = 600
test "$(cat "$pool/$volume/saved")" = flushed
test "$(stat -c %u:%g "$pool/$volume/saved")" = 1000:1000
project=$(sed -n 's/^COMPOSE_PROJECT_NAME=//p' "$target/.env")
[[ $project =~ ^zcrestore[a-f0-9]{20}$ ]]
test -z "$(docker ps -q --filter "label=com.docker.compose.project=$project")"
test -z "$(docker ps -aq --filter "label=io.zcloud.node=$scope")"
if recover 2>errors; then exit 1; fi
grep -q 'Target sudah ada' errors
python3 - "$target" "$(docker info --format '{{.ID}}')" <<'PY'
from pathlib import Path
import sqlite3, sys
target = Path(sys.argv[1])
old = Path('data/snapshot')
key = 'ZCLOUD_AUTH_ENCRYPTION_KEY='
def value(root):
    return next(s for s in (root/'.env').read_text().splitlines() if s.startswith(key))
assert value(target) == value(old)
db = sqlite3.connect(target/'.engine/node.sqlite')
source = sqlite3.connect(old/'node.sqlite')
assert db.execute('SELECT engine_id FROM node').fetchone() == (sys.argv[2],)
for table in ('session_keys','instances','storage_projects'):
    assert db.execute('SELECT * FROM '+table).fetchall() == source.execute('SELECT * FROM '+table).fetchall()
PY
if docker run --rm --network none --user 1000:1000 --mount "type=volume,source=$volume,target=/data" \
  --entrypoint dd postgres:16-alpine if=/dev/zero of=/data/overflow bs=1M count=12 2>errors; then exit 1; fi
grep -Ei 'Disk quota exceeded|No space left on device' errors >/dev/null
compose=(docker compose --env-file "$target/.env" -p "$project" -f "$repo/compose.yml")
"${compose[@]}" up -d --wait postgres
test "$("${compose[@]}" exec -T postgres psql -U qa -Atc 'SELECT count(*) FROM subscriptions')" = 1
echo 'PASS: empty target protection, database, rebind, volume, session key, XFS enforcement and activation boundary'

unlink "$pool/$volume/overflow"
helper=$(docker build -q -f checkout/engine/Dockerfile.quota checkout/engine)
cli() {
  "${compose[@]}" run --rm --no-deps -T -e "ZCLOUD_RESTORE_QUOTA_IMAGE=$helper" \
    --entrypoint node agent --disable-warning=ExperimentalWarning engine/cli.mjs "$@"
}
test "$(cli node verify-restore)" = "$scope"
cli node status | python3 -Ic 'import json,sys; assert json.load(sys.stdin)["runtimeReady"] is True'
# A missing binding must not cause an empty replacement volume to be created.
docker volume rm "$volume" >/dev/null
if cli node verify-restore 2>errors; then exit 1; fi
grep -q 'Volume restore atau kuota tidak tersedia' errors
if docker volume inspect "$volume" >/dev/null 2>&1; then exit 1; fi
# Reattach the same intact QA data and project.
id=${volume#zc-$scope-}
cli instance prepare-storage "${id%-session}" >/dev/null
test "$(cli node verify-restore)" = "$scope"
cli reconcile >/dev/null
bot=${volume%-session}
for _ in {1..40}; do
  if docker exec -i "$bot" node control.mjs --json <<<'{"action":"whatsapp-status"}' 2>/dev/null | grep -q unpaired; then break; fi
  sleep 1
done
docker exec -i "$bot" node control.mjs --json <<<'{"action":"whatsapp-status"}' | grep -q unpaired
cli reconcile >/dev/null
test "$(docker ps -q --filter "label=io.zcloud.node=$scope" | wc -l)" = 1
test "$(docker exec "$bot" cat /state/saved)" = flushed
echo 'PASS: two reconciliations, one running synthetic runtime, data preserved'
