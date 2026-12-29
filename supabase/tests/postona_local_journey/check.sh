#!/bin/bash
# Design 89. Offline stage A. No podman, supabase, DB, app, Simulator or HTTP service.
set -eu
umask 077
cd "$(dirname "$0")"
out="$1"
[[ "$out" == "$HOME"/Developer/postona-pg17-runs/h4-local-journey-20261229-30* && ! -L "$out" && -d "$out" ]]
[[ "$(cd "$out" && pwd -P)" == "$out" ]]
[[ "$(git branch --show-current)" == postona/m10-ai-send-journey ]]
[[ ! -e "$out/work/status" ]]
export PYTHONDONTWRITEBYTECODE=1 GIT_NO_LAZY_FETCH=1
mkdir -p "$out/work"
# Task 30: preserve H5's three known failures separately. Never hide a new failure.
if python3 -B -I test_check_output.py >"$out/check-output.log" 2>&1; then
  echo PASS >"$out/output-status"
else
  python3 -B -I - "$out" <<'PY'
from pathlib import Path
import sys,re
out=Path(sys.argv[1])
log=(out/'check-output.log').read_text()
failures=re.findall(r'^FAIL: (test_\w+) ',log,re.M)
if sorted(failures)!=['test_default','test_fail_closed','test_untrusted_identifiers_and_shape'] or 'FAILED (failures=3)' not in log:
    raise SystemExit('UNEXPECTED_CHECK_OUTPUT_FAILURE')
(out/'output-status').write_text('FAIL_3_H5_PENDING')
PY
fi
cat "$out/output-status"
echo
python3 -B -I test_journey.py
python3 -B -I test_stack.py
# Read the approved cache directly. Each graph stays offline and cached-only.
deno_local() {
  /usr/bin/env -i PATH=/usr/bin:/bin:/opt/homebrew/bin DENO_DIR="$HOME/Developer/postona-deno-cache" HOME="$out/work" \
    DENO_NO_UPDATE_CHECK=1 DENO_NO_PROMPT=1 H4_ISOLATED=synthetic-v1 SUPABASE_URL=http://127.0.0.1:8000 /usr/bin/sandbox-exec -p '(version 1)(allow default)(deny network*)' \
    /opt/homebrew/bin/deno "$@"
}
export DENO_DIR="$HOME/Developer/postona-deno-cache"
python3 -B -I -c 'import pathlib,sys;sys.path.insert(0,".");import checks;checks.verify()' "$out"
deno_local test --cached-only --no-config --no-lock --deny-net --deny-env --deny-run --no-prompt "$out/work/offline/offline_test.ts"
deno_local check --cached-only --no-config --no-lock --node-modules-dir=none "$out/work/original/journey.ts"
export H4_ISOLATED=synthetic-v1 SUPABASE_URL=http://127.0.0.1:8000
deno_local run --cached-only --no-config --no-lock --deny-net --allow-env=H4_ISOLATED,SUPABASE_URL --allow-read="$out/work/offline" bundle.ts "$out/work/offline"
deno_local test --cached-only --no-config --no-lock --no-check --deny-net --deny-env --deny-run --no-prompt "$out/work/offline/bundle_test.ts"
python3 -I -B closure_report.py "$out"
echo A_STATIC_OK
