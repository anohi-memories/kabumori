#!/usr/bin/env bash
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd -P)"
h3="${1:?Usage: run-harness.sh /absolute/path/to/postona-m2-tests}"
h3="$(cd "$h3" && pwd -P)"
h3_head="$(git -C "$h3" rev-parse HEAD)"
world="$h3/supabase/candidates/postona_ai_v2/world"
tests="$h3/supabase/candidates/postona_ai_v2/tests"
# The other slot may still be working. Use its committed world/oracle only.
if [[ -n "$(git -C "$h3" status --porcelain --untracked-files=all -- tools/postona-pg17 supabase/candidates/postona_ai_v2/world supabase/candidates/postona_ai_v2/tests)" ]]; then
  echo "H3 harness or expectations have uncommitted changes; select a committed snapshot." >&2
  exit 1
fi
printf 'H3 input HEAD: %s\n' "$h3_head"
exec "$h3/tools/postona-pg17/run.sh" "$here" \
  --world-manifest "$world/W-IR12.tsv" \
  --down "$here/down" \
  --catalog-audit "$tests/concurrency/acl.py" \
  --expect "$tests/expected-acl-m2e.json" \
  --tests "$here/tests/functional" \
  --cleanup
