#!/usr/bin/env bash
# Run as root in CI. Every Docker call goes to the shell function below.
set -euo pipefail
(( EUID == 0 ))
umask 077
root=$(mktemp -d)
trap 'rm -rf -- "$root"' EXIT
touch "$root/.zcloud-install"
printf 'ZCLOUD_SITE=:80\nZCLOUD_AUTH_ENCRYPTION_KEY=synthetic\n' > "$root/.env"
age-keygen -o "$root/key" 2>/dev/null
recipient=$(age-keygen -y "$root/key")
docker() {
  case "$*" in
    *'node scope') printf '%032d\n' 1 ;;
    *'ps --status running -q api') echo api ;;
    'container ls '*) echo bot ;;
    *'stop --timeout '*) echo stop >> "$root/events" ;;
    *'start api'|'container start bot') echo start >> "$root/events" ;;
    *pg_dump*) echo dump ;;
    *pg_restore*) grep -qx dump ;;
    *'node backup') printf '%s\n' "$backup_dir" >> "$root/staging"; echo synthetic-session-key ;;
    'volume ls '*) printf 'zc-%032d-test-session\n' 1 ;;
    'run '*) [[ ! -f "$root/fail" ]] || return 1; echo data | gzip ;;
    *) return 1 ;;
  esac
}
export root
run_backup() { bash -c "$(declare -f docker); source backup.sh" qa "$root/out" "$1" "$root"; }
if run_backup invalid 2>/dev/null; then exit 1; fi
test ! -e "$root/events"
touch "$root/fail"
if run_backup "$recipient"; then exit 1; fi
test "$(grep -c start "$root/events")" = 2
test -s "$root/staging" && test ! -e "$(tail -1 "$root/staging")"
test -z "$(ls -A "$root/out")"
rm "$root/fail"
run_backup "$recipient"
test "$(grep -c start "$root/events")" = 4
test -s "$root/staging" && test ! -e "$(tail -1 "$root/staging")"
test "$(ls -A "$root/out" | wc -l)" = 1
mkdir "$root/restore"
age -d -i "$root/key" "$root/out/"*.tar.age | tar -xf - -C "$root/restore"
cd "$root/restore"
sha256sum -c SHA256SUMS
test -f COMPLETE
cmp .env "$root/.env"
grep -qx synthetic-session-key node.sqlite
gzip -dc volumes/*.tar.gz | grep -qx data
