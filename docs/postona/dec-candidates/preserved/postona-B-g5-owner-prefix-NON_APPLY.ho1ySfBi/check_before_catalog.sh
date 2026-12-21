#!/bin/sh
# Exit 2 records a missing authority prerequisite. Do not run comparison.
root=$(CDPATH='' cd -- "$(dirname -- "$0")" && pwd) || exit 1
catalog=/tmp/postona-B-07-98b-catalog-NON_APPLY.1gng3VRx
python3 -B "$root/preflight.py" "$@" &&
    python3 -B "$catalog/check_catalog.py" --baseline "$catalog/fixtures/baseline.json" \
        --baseline-sha256 "$(cat "$catalog/fixtures/BASELINE.SHA256")" \
        --before "$catalog/fixtures/before.json" --after "$catalog/fixtures/after.json"
