#!/bin/sh
set -eu
fail() { echo "Kuota XFS: $*" >&2; exit 1; }
action=${1:-}
[ "$(stat -f -c %T /storage)" = xfs ] || fail 'Direktori harus berada di filesystem XFS.'
state=$(xfs_quota -x -c 'state -p' /storage)
printf '%s\n' "$state" | grep -q 'Enforcement: ON' || fail 'Aktifkan project quota pada mount XFS.'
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
  xfs_quota -x -c "limit -p bsoft=0 bhard=0 $project" /storage
  exit 0
fi

case "$action" in
  create)
    if [ ! -d "$path" ]; then
      mkdir -m 0700 "$path"
      chown 1000:1000 "$path"
    fi
    xfs_quota -x -c "project -s -p $path $project" /storage
    xfs_quota -x -c "limit -p bsoft=0 bhard=${mib}m $project" /storage
    ;;
  verify|resize) [ -d "$path" ] || fail 'Direktori volume tidak ditemukan.' ;;
  *) fail 'Aksi tidak valid.' ;;
esac
actual=$(xfs_io -c "stat" "$path" | awk '/fsxattr.projid/ {print $NF}')
if [ "$actual" != "$project" ]; then
  fail 'Project ID tidak terpasang.'
fi
if [ "$action" = resize ]; then
  xfs_quota -x -c "limit -p bsoft=0 bhard=${mib}m $project" /storage
fi
quota=$(xfs_quota -x -c "quota -p -b -N $project" /storage)
printf '%s\n' "$quota" | awk -v hard="$((mib * 1024))" '$4 == hard {ok=1} END {exit !ok}' ||
  fail 'Batas disk tidak masuk ke konfigurasi kernel.'
