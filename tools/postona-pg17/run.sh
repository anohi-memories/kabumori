#!/usr/bin/env bash
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd -P)"
exec /usr/bin/python3 -I -B "$here/run.py" "$@"
