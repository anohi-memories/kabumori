#!/bin/bash
# Offline stage A. No podman, supabase, DB, app, Simulator or HTTP service.
set -eu
umask 077
cd "$(dirname "$0")"
out="$1"
[[ "$out" == "$HOME"/Developer/postona-pg17-runs/h4-local-journey-* && ! -L "$out" && -d "$out" ]]
[[ "$(cd "$out" && pwd -P)" == "$out" ]]
[[ "$(git branch --show-current)" == postona/m7-rollout-order ]]
[[ ! -e "$out/work/status" ]]
export PYTHONDONTWRITEBYTECODE=1 GIT_NO_LAZY_FETCH=1
mkdir -p "$out/work"
python3 -B -I test_check_output.py
python3 -B -I test_journey.py
python3 -B -I test_stack.py
if [[ ! -d "$out/work/cache" ]]; then
  python3 -B -I - "$out" <<'PY'
import shutil,sys,os
from pathlib import Path
src=Path.home()/'Developer/postona-deno-cache'
assert src.is_dir() and not src.is_symlink()
shutil.copytree(src,Path(sys.argv[1])/'work/cache',
  ignore=lambda p,names:[n for n in names if n.startswith('.env') or os.path.islink(os.path.join(p,n)) or n.endswith(('-wal','-shm'))])
PY
fi
deno_local() {
  /usr/bin/env -i PATH=/usr/bin:/bin:/opt/homebrew/bin DENO_DIR="$out/work/cache" HOME="$out/work" \
    DENO_NO_UPDATE_CHECK=1 DENO_NO_PROMPT=1 H4_ISOLATED=synthetic-v1 SUPABASE_URL=http://127.0.0.1:8000 /usr/bin/sandbox-exec -p '(version 1)(allow default)(deny network*)' \
    /opt/homebrew/bin/deno "$@"
}
export DENO_DIR="$out/work/cache"
python3 -B -I -c 'import pathlib,sys;sys.path.insert(0,".");import checks;checks.verify()' "$out"
deno_local test --cached-only --no-config --no-lock --deny-net --deny-env --deny-run --no-prompt offline_test.ts
deno_local check --cached-only --no-config --no-lock --node-modules-dir=none "$out/work/original/journey.ts"
export H4_ISOLATED=synthetic-v1 SUPABASE_URL=http://127.0.0.1:8000
deno_local run --cached-only --no-config --no-lock --deny-net --allow-env=H4_ISOLATED,SUPABASE_URL --allow-read="$out/work/offline" bundle.ts "$out/work/offline"
deno_local test --cached-only --no-config --no-lock --no-check --deny-net --deny-env --deny-run --no-prompt "$out/work/offline/bundle_test.ts"
python3 -I -B closure_report.py "$out"
echo A_STATIC_OK
