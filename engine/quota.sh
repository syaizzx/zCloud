#!/bin/sh
set -eu
fail() { echo "Kuota XFS: $*" >&2; exit 1; }
action=${1:-}
[ "$(stat -f -c %T /storage)" = xfs ] || fail 'Direktori harus berada di filesystem XFS.'
project-quota check || fail 'Aktifkan project quota pada mount XFS.'
[ "$action" != check ] || exit 0
name=$2
project=$3
mib=$4
printf '%s\n' "$name" | grep -Eq '^zc-[a-f0-9]{32}-[a-z0-9-]{1,32}-session$' || fail 'Volume tidak valid.'
printf '%s\n' "$project" | grep -Eq '^[1-9][0-9]{0,8}$' || fail 'Project ID tidak valid.'
printf '%s\n' "$mib" | grep -Eq '^[1-9][0-9]{0,7}$' || fail 'Batas disk tidak valid.'
scope=$(printf '%s' "$name" | cut -d- -f2)
owner=/storage/.zcloud-node-scope
(set -C; printf '%s\n' "$scope" > "$owner") 2>/dev/null || true
[ ! -L "$owner" ] && [ "$(cat "$owner")" = "$scope" ] || fail 'Mount kuota harus khusus untuk satu node zCloud.'
path="/storage/$name"
[ ! -L "$path" ] || fail 'Direktori volume tidak valid.'

if [ "$action" = delete ]; then
  [ -d "$path" ] || exit 0
  actual=$(xfs_io -c "stat" "$path" | awk '/fsxattr.projid/ {print $NF}')
  [ "$actual" = "$project" ] || fail 'Project ID volume berbeda.'
  rm -rf -- "$path"
  project-quota set "$project" 0
  exit 0
fi

case "$action" in
  create)
    if [ ! -d "$path" ]; then
      mkdir -m 0700 "$path"
      chown 1000:1000 "$path"
    fi
    actual=$(xfs_io -c stat "$path" | awk '/fsxattr.projid/ {print $NF}')
    if [ "$actual" != "$project" ]; then
      [ "$actual" = 0 ] && [ -z "$(ls -A "$path")" ] || fail 'Direktori memakai project lain atau berisi data.'
      xfs_io -c "chproj $project" "$path"
    fi
    xfs_io -c 'chattr +P' "$path"
    project-quota set "$project" "$mib"
    ;;
  verify|resize) [ -d "$path" ] || fail 'Direktori volume tidak ditemukan.' ;;
  *) fail 'Aksi tidak valid.' ;;
esac
actual=$(xfs_io -c "stat" "$path" | awk '/fsxattr.projid/ {print $NF}')
if [ "$actual" != "$project" ]; then
  fail 'Project ID tidak terpasang.'
fi
if [ "$action" = resize ]; then
  project-quota set "$project" "$mib"
fi
project-quota verify "$project" "$mib" || fail 'Batas disk tidak masuk ke konfigurasi kernel.'
