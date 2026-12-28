#!/usr/bin/env bash
# stdout is reserved for the verified mount point.
set -Eeuo pipefail
umask 077
fail() { echo "Kuota zCloud — $*" >&2; exit 1; }
id=$(printf '%s' "${1:?Folder instalasi wajib diisi}" | sha256sum | cut -c1-16)
root=/var/lib/zcloud-storage
base="$root/$id"
target=${2:-$base/data}
[[ "$target" =~ ^/[-a-zA-Z0-9_./]+$ && "$target" != / && "$(realpath -m "$target")" == "$target" ]] ||
  fail 'Gunakan path mount XFS absolut tanpa symlink.'

if [[ "$target" == "$base/data" ]]; then
  [[ -d /run/systemd/system ]] || fail 'Siapkan mount XFS khusus dengan prjquota di ZCLOUD_XFS_STORAGE_DIR.'
  for dir in "$root" "$base"; do
    if [[ ! -e "$dir" ]]; then mkdir -m 0700 "$dir"; fi
    [[ ! -L "$dir" && -d "$dir" && "$(stat -c %u:%a "$dir")" == 0:700 ]] || fail "Periksa pemilik dan izin $dir."
  done
  exec 9>"$base/setup.lock"
  flock -n 9 || fail 'Pemasangan lain sedang berjalan.'
  image="$base/pool.xfs"
  unit=$(systemd-escape --path --suffix=mount "$target")
  file="/etc/systemd/system/$unit"
  [[ ! -L "$image" && ! -L "$file" ]] || fail 'Symlink tidak diizinkan.'
  if ! findmnt -M "$target" >/dev/null; then
    mkdir -p "$target"
    [[ -z "$(ls -A "$target")" ]] || fail 'Titik mount berisi data.'
  fi
  if [[ ! -e "$image" ]]; then
    [[ ! -e "$file" && -z "${2:-}" ]] || fail 'Image sebelumnya hilang. Pulihkan backup sebelum melanjutkan.'
    if ! command -v mkfs.xfs >/dev/null; then
      apt-get update >&2
      DEBIAN_FRONTEND=noninteractive apt-get install -y xfsprogs >&2
    fi
    size=$(df -Pm "$base" | awk 'END {print int($4/3)}')
    (( size >= 1280 )) || fail 'Sisakan minimal 3840 MiB atau gunakan mount XFS khusus.'
    if (( size > 16384 )); then size=16384; fi
    echo "Menyiapkan file XFS sebesar $size MiB di $base." >&2
    tmp=$(mktemp "$base/.pool.XXXXXXXX")
    trap 'rm -f -- "$tmp"' EXIT
    fallocate -l "${size}M" "$tmp"
    mkfs.xfs -K "$tmp" >&2
    mv -T "$tmp" "$image"
  fi
  [[ -f "$image" && "$(stat -c %u:%a "$image")" == 0:600 ]] || fail 'Periksa file pool.xfs.'
  if [[ ! -e "$file" ]]; then
    cat > "$file" <<UNIT
[Unit]
Description=zCloud customer storage
Before=docker.service
RequiresMountsFor=$base

[Mount]
What=$image
Where=$target
Type=xfs
Options=loop,prjquota,nodev,nosuid,noexec

[Install]
WantedBy=multi-user.target
UNIT
    chmod 0644 "$file"
  fi
  systemctl daemon-reload
  systemctl enable --now "$unit" >&2
  device=$(findmnt -nro SOURCE -M "$target")
  losetup -j "$image" -n -O NAME | grep -Fxq "$device" || fail 'Sumber mount tidak cocok dengan pool.xfs.'
fi
[[ "$(findmnt -nro FSTYPE -M "$target")" == xfs ]] || fail 'Mount XFS khusus tidak ditemukan.'
findmnt -nro OPTIONS -M "$target" | grep -Eq '(^|,)(pquota|prjquota)(,|$)' || fail 'Aktifkan project quota XFS.'
printf '%s\n' "$target"
