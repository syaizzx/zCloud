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
    *'ps --status running -q api') if [[ $scenario != idle ]]; then echo api; fi ;;
    *'ps --status running -q agent') echo agent ;;
    *'stop --timeout 120 agent') echo stop-agent >> "$root/events" ;;
    'container ls --all '*)
      if [[ $scenario != idle ]]; then printf 'bot\nlate\n'; fi ;;
    'container inspect '*'.State.StartedAt'*)
      if [[ $scenario == inspect-error ]]; then return 1; fi
      echo 'bot exited 0 1 2'
      if [[ $scenario == killed-bot ]]; then echo 'late exited 137 1 2'
      elif [[ $scenario == transient && -e $root/copied ]]; then echo 'late exited 0 3 4'
      else echo 'late exited 0 1 2'; fi ;;
    'container inspect '*)
      if [[ $scenario == killed-"${!#}" ]]; then echo exited:137; else echo exited:0; fi ;;
    *'start agent') echo start-agent >> "$root/events" ;;
    *'stop --timeout 120 api') echo stop-api >> "$root/events" ;;
    'container ls '*)
      if [[ $scenario == inventory-error ]]; then return 1; fi
      if [[ $scenario == idle ]]; then return 0; fi
      if ! grep -qx stop-bots "$root/events" 2>/dev/null; then
        echo bot
        # A provisioning worker finishes while the API is shutting down.
        if grep -qx stop-api "$root/events" 2>/dev/null; then echo late; fi
      elif [[ $scenario == busy ]] || { [[ $scenario == resumed ]] && [[ -e $root/copied ]]; }; then
        echo unexpected
      fi ;;
    'container stop --timeout 15 bot late') echo stop-bots >> "$root/events" ;;
    'container start bot late') echo start-bots >> "$root/events" ;;
    *'start api') echo start-api >> "$root/events" ;;
    *pg_dump*) echo dump ;;
    *pg_restore*) grep -qx dump ;;
    *'node backup') printf '%s\n' "$backup_dir" >> "$root/staging"; echo synthetic-session-key ;;
    'volume ls '*) printf 'zc-%032d-test-session\n' 1 ;;
    'run '*) [[ $scenario != copy-error ]] || return 1; touch "$root/copied"; echo data | gzip ;;
    *) return 1 ;;
  esac
}
export root
run_backup() { bash -c "$(declare -f docker); source backup.sh" qa "$root/out" "$1" "$root"; }
if run_backup invalid 2>/dev/null; then exit 1; fi
test ! -e "$root/events"
for mode in demo panel; do
  echo "ZCLOUD_MODE=$mode" >> "$root/.env"
  if run_backup "$recipient" 2>"$root/errors"; then exit 1; fi
  grep -q 'Backup node memerlukan mode WhatsApp' "$root/errors"
  test ! -e "$root/events"
  sed -i '/^ZCLOUD_MODE=/d' "$root/.env"
done
export scenario
cycle=$'stop-api\nstop-agent\nstop-bots\nstart-bots\nstart-agent\nstart-api'
for scenario in killed-api killed-agent inventory-error busy killed-bot inspect-error transient copy-error resumed idle normal; do
  : > "$root/events"
  rm -f "$root/copied"
  if [[ $scenario == normal || $scenario == idle ]]; then
    run_backup "$recipient"
  else
    if run_backup "$recipient" 2>"$root/errors"; then exit 1; fi
    test -z "$(ls -A "$root/out")"
  fi
  case "$scenario" in
    killed-agent|inventory-error) test "$(cat "$root/events")" = $'stop-api\nstop-agent\nstart-agent\nstart-api' ;;
    killed-api) test "$(cat "$root/events")" = $'stop-api\nstart-api' ;;
    idle) test "$(cat "$root/events")" = $'stop-agent\nstart-agent'; mv "$root/out/"*.tar.age "$root/idle.tar.age" ;;
    *) test "$(cat "$root/events")" = "$cycle" ;;
  esac
  case "$scenario" in
    killed-bot) grep -q 'Bot tidak berhenti dengan bersih' "$root/errors" ;;
    transient) grep -q 'Kondisi bot berubah saat penyalinan' "$root/errors" ;;
    inspect-error) grep -q 'Gagal memeriksa kondisi bot' "$root/errors" ;;
  esac
  if [[ $scenario == busy || $scenario == killed-bot || $scenario == inspect-error ]]; then test ! -e "$root/copied"; fi
  if [[ $scenario == resumed || $scenario == transient ]]; then test -e "$root/copied"; fi
  if [[ -s "$root/staging" ]]; then test ! -e "$(tail -1 "$root/staging")"; fi
  echo "PASS: $scenario"
done
test -s "$root/staging"
test "$(ls -A "$root/out" | wc -l)" = 1
mkdir "$root/restore"
age -d -i "$root/key" "$root/out/"*.tar.age | tar -xf - -C "$root/restore"
cd "$root/restore"
sha256sum -c SHA256SUMS
test -f COMPLETE
cmp .env "$root/.env"
grep -qx synthetic-session-key node.sqlite
gzip -dc volumes/*.tar.gz | grep -qx data
