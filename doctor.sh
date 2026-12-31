#!/usr/bin/env bash
set -eu
export PATH=/usr/sbin:/usr/bin:/sbin:/bin
unset CDPATH
here=$(cd -- "$(dirname -- "$0")" && pwd -P)
exec /usr/bin/env -i PATH="$PATH" /usr/bin/python3 -IB "$here/infra/doctor.py" "$@"
