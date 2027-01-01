#!/usr/bin/env bash
set -Eeuo pipefail
# Sourced only by test/backup-worker.sh --crash in a disposable Compose project.
[[ ${BASH_SOURCE[0]} != "$0" && ${1:-} == --crash && $project =~ ^zcworker[a-f0-9]{20}$ && $scope =~ ^[a-f0-9]{32}$ && $PWD == "$root" ]]
trap 'echo "Crash QA failed at line $LINENO" >&2' ERR
query() { sql -q -c "$1"; }
wait_sql() {
  local query_text=$1 expected=$2
  for ((tick=0; tick<${3:-60}; tick++)); do
    if [[ $(query "$query_text") == "$expected" ]]; then return 0; fi
    sleep 1
  done
  echo "Crash QA timed out at line ${BASH_LINENO[0]}" >&2
  return 1
}
billing() {
  docker exec -i -w /app/apps/api "$api" node --input-type=module - "$1" < "$repo/test/fixtures/crash-billing.mjs"
}
online() {
  for _ in {1..30}; do
    if docker exec "$api" wget -q -Y off -T 3 -O /dev/null http://127.0.0.1:4000/healthz 2>/dev/null; then return 0; fi
    sleep 1
  done
  return 1
}
crash() {
  [[ $(docker inspect -f '{{index .Config.Labels "com.docker.compose.project"}}' "$api") == "$project" ]]
  docker kill --signal KILL "$api" >/dev/null
  [[ $(docker wait "$api") == 137 ]]
}
restart() { docker start "$api" >/dev/null; online; }
paid() {
  [[ $(query 'SELECT count(*) FROM payments') == 1 ]]
  [[ $(query 'SELECT count(*) FROM invoices') == 1 ]]
  [[ $(query 'SELECT count(*) FROM orders') == 1 ]]
  [[ $(query 'SELECT count(*) FROM refunds') == 0 ]]
  [[ $(query "SELECT count(*) FROM audit_logs WHERE action='billing.payment.settled'") == 1 ]]
  [[ $(sql -q <<'SQL'
SELECT count(*) FROM payments p JOIN invoices i ON p."invoiceId"=i.id JOIN orders o ON i."orderId"=o.id
WHERE p.status='SETTLED' AND i.status='PAID' AND o.status='PAID' AND p."paidAt"=i."paidAt"
AND p."amountIDR"=45000 AND i."amountIDR"=45000 AND o."amountIDR"=45000 AND o."userId"='buyer';
SQL
) == 1 ]]
}
pending() {
  paid
  [[ $(query 'SELECT count(*) FROM subscriptions') == 0 ]]
  [[ $(query 'SELECT count(*) FROM managed_instances') == 0 ]]
  [[ $(query 'SELECT count(*) FROM invoices WHERE "subscriptionId" IS NOT NULL') == 0 ]]
}

# Prevent the first worker from advancing past a committed settlement.
query "SET application_name='qa-settlement'; SELECT pg_advisory_lock(560083,1); SELECT pg_sleep(120)" >/dev/null 2>&1 &
holder=$!
wait_sql "SELECT count(*) FROM pg_locks WHERE locktype='advisory' AND granted" 1
"${compose[@]}" up -d api
api=$("${compose[@]}" ps -q api)
online
billing buy
crash
pending
identity=$(query 'SELECT id FROM invoices' | tr -d '\n' | sha256sum | cut -c1-32)
bot="zc-$scope-order-${identity:0:26}"
label="label=io.zcloud.node=$scope"
[[ -z $(docker ps -aq --filter "$label") ]]
[[ $(query "SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE application_name='qa-settlement'") == t ]]
wait "$holder" || :
echo "PASS crash after verified mock settlement, before any allocation"
"${compose[@]}" stop agent
restart
billing replay
attempts='SELECT "provisioningAttempts" FROM invoices'
wait_sql "$attempts" 2
crash
pending
[[ $(query "$attempts") == 2 ]]
restart
[[ $(query "$attempts") == 2 ]]
echo "PASS retries persisted through SIGKILL and duplicate notifications"
wait_sql "$attempts" 10 145
[[ $(query 'SELECT "provisioningIssue" FROM invoices') == review:runtime ]]
crash
restart
billing replay
sleep 17
[[ $(query "$attempts") == 10 ]]
billing offline
pending
[[ -z $(docker ps -aq --filter "$label") ]]
"${compose[@]}" start agent
billing retry
[[ $(query "SELECT count(*) FROM audit_logs WHERE action='billing.retry-invoice'") == 1 ]]
echo "PASS retry limit, review visibility and operator password/TOTP retry"

# Synthetic control.mjs marks the moment when the real container is already healthy.
for _ in {1..90}; do
  if docker exec "$bot" test -e /state/checking 2>/dev/null; then break; fi
  sleep 1
done
docker exec "$bot" test -e /state/checking
crash
pending
cid=$(docker inspect -f '{{.Id}}' "$bot")
[[ $(docker inspect -f '{{.State.Health.Status}}' "$cid") == healthy ]]
docker exec "$bot" sh -ec 'echo synthetic > /state/crash-marker'
inventory() {
  python3 -IB - "$identity" "$scope" "$1" <<'PY'
import hashlib, sqlite3, sys
from pathlib import Path
identity, scope, step = sys.argv[1:]
db = sqlite3.connect("file:state/node.sqlite?mode=ro", uri=True)
assert db.execute("SELECT scope FROM node").fetchall() == [(scope,)]
expected = "order-" + identity[:26]
assert db.execute("SELECT id, identity, cpu_milli, memory_mib, storage_mib FROM instances").fetchall() == [
    (expected, identity, 500, 512, 1024)]
keys = db.execute("SELECT instance_id, secret FROM session_keys").fetchall()
assert len(keys) == 1 and keys[0][0] == expected and keys[0][1]
digest = hashlib.sha256(keys[0][1].encode()).digest()
marker = Path("session.digest")
if step == "before":
    marker.write_bytes(digest)
else:
    assert marker.read_bytes() == digest
PY
}
inventory before
echo "PASS API killed during agent response, original container healthy"

# Simulate a separate exhausted review while Docker still holds the allocation.
query "UPDATE invoices SET \"provisioningAttempts\"=10, \"provisioningIssue\"='review:runtime'"
# The last insert in the activation transaction is blocked *before* COMMIT.
sql -q <<'SQL'
CREATE FUNCTION pause_activation() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  PERFORM pg_sleep(10);
  RETURN NEW;
END $$;
CREATE TRIGGER qa_pause BEFORE INSERT ON audit_logs
FOR EACH ROW WHEN (NEW.action='instance.provisioned') EXECUTE FUNCTION pause_activation();
SQL
restart
billing blocked
pending
billing retry
echo "PASS refund blocked for an unclaimed bot, activation can still be retried"

wait_sql "SELECT count(*) FROM pg_stat_activity WHERE wait_event='PgSleep' AND query LIKE '%audit_logs%'" 1
crash
wait_sql "SELECT count(*) FROM pg_stat_activity WHERE wait_event='PgSleep'" 0
pending
sql -q -c 'DROP TRIGGER qa_pause ON audit_logs; DROP FUNCTION pause_activation()'
echo "PASS SIGKILL before activation commit rolled back all partial rows"
restart
wait_sql 'SELECT count(*) FROM managed_instances' 1
billing replay
sleep 17
paid
[[ $(query 'SELECT count(*) FROM subscriptions') == 1 ]]
[[ $(query 'SELECT count(*) FROM managed_instances') == 1 ]]
[[ $(query "SELECT count(*) FROM audit_logs WHERE action='instance.provisioned'") == 1 ]]
[[ $(sql -q <<'SQL'
SELECT m."engineIdentity" FROM managed_instances m
JOIN subscriptions s ON s.id=m."subscriptionId" AND s."userId"=m."ownerId"
JOIN invoices i ON i."subscriptionId"=s.id AND i."userId"=m."ownerId"
JOIN orders o ON o.id=i."orderId" AND o."subscriptionId"=s.id AND o."userId"=m."ownerId"
WHERE m."ownerId"='buyer' AND s.status='ACTIVE' AND i."provisioningIssue" IS NULL AND s."expiresAt"=i."activeUntil";
SQL
) == "$identity" ]]
[[ $(docker ps -aq --no-trunc --filter "$label") == "$cid" ]]
[[ $(docker volume ls -q --filter "$label") == "$bot-session" ]]
[[ $(docker exec "$cid" cat /state/crash-marker) == synthetic ]]
[[ $(docker network ls --format '{{.Name}}' --filter "$label") == "$bot-net" ]]
inventory after
echo "PASS one settlement, one subscription, one original bot and volume after recovery"

# Separate synthetic payment at the review limit, with no resources to reclaim.
sql -q <<'SQL'
INSERT INTO orders (id,"userId","planId",status,"amountIDR","idempotencyKey","updatedAt")
  SELECT 'emptyorder','buyer',id,'PAID',45000,'empty',now() FROM plans WHERE slug='starter';
INSERT INTO invoices (id,number,"userId","orderId","amountIDR",status,"dueAt","paidAt","updatedAt","provisioningAttempts","provisioningIssue")
  VALUES ('unallocated','EMPTY','buyer','emptyorder',45000,'PAID',now(),now(),now(),10,'review:runtime');
INSERT INTO payments (id,"invoiceId",provider,"externalId","amountIDR",status,"paidAt","updatedAt")
  VALUES ('emptypayment','unallocated','midtrans','empty',45000,'SETTLED',now(),now());
SQL
billing refund
billing duplicate
[[ $(query "SELECT status FROM orders WHERE id='emptyorder'") == REFUND_PENDING ]]
[[ $(query "SELECT status FROM payments WHERE id='emptypayment'") == SETTLED ]]
[[ $(query "SELECT count(*) FROM refunds WHERE status='PENDING' AND \"paymentId\"='emptypayment' AND \"amountIDR\"=45000") == 1 ]]
[[ $(query 'SELECT count(*) FROM subscriptions') == 1 ]]
echo "PASS one pending refund for an unallocated order, payment still settled"

# Also detect Docker leftovers without any SQLite instance record.
labels=(--label "io.zcloud.node=$scope")
docker container create --network none "${labels[@]}" --label io.zcloud.instance=qa-container node:24.13.0-alpine >/dev/null
docker network create --internal "${labels[@]}" --label io.zcloud.instance=qa-network "qa-$scope" >/dev/null
docker volume create "${labels[@]}" --label io.zcloud.instance=qa-volume "qa-$scope" >/dev/null
for item in qa-container qa-network qa-volume; do
 agent instance allocation "$item" |grep -q '"allocated": true'
 echo "PASS $item"
done
agent instance allocation qa-empty |grep -q '"allocated": false'
echo "PASS empty ID in same scope"
