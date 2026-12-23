#!/usr/bin/env bash
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd -P)"
repo="$(git -C "$here" rev-parse --show-toplevel)"
h3="${1:?Usage: run-harness.sh /absolute/path/to/postona-m2-tests [W-IR12|W-G4] [IR12 test directory]}"
h3="$(cd "$h3" && pwd -P)"
mode="${2:-W-IR12}"
docs="$repo/docs/postona/m2f"
h3_head="$(git -C "$h3" rev-parse HEAD)"
world="$h3/supabase/candidates/postona_ai_v2/world"
tests="$h3/supabase/candidates/postona_ai_v2/tests"
# Read only committed H3 harness files.
if [[ -n "$(git -C "$h3" status --porcelain --untracked-files=all -- tools/postona-pg17 supabase/candidates/postona_ai_v2/world supabase/candidates/postona_ai_v2/tests)" ]]; then
  echo "H3 harness or expectations have uncommitted changes; select a committed snapshot." >&2
  exit 1
fi
printf 'H3 input HEAD: %s\n' "$h3_head"
case "$mode" in
  W-G4)
    exec /usr/bin/python3 -I -B "$docs/run-w-g4.py" "$repo" "$h3" "$here" "$here/tests/w-g4/01_m2f.sql"
    ;;
  W-IR12)
    # Deliberately exclude 08 from the stand-in world.
    stage="$(mktemp -d /private/tmp/postona-m2-ir12.XXXXXX)"
    trap 'rm -rf "$stage"' EXIT
    mkdir "$stage/up" "$stage/down"
    for source in "$here"/0[1-7]_*.sql; do cp "$source" "$stage/up/"; done
    for source in "$here"/down/0[1-7]_*.sql; do cp "$source" "$stage/down/"; done
    "$h3/tools/postona-pg17/run.sh" "$stage/up" \
      --world-manifest "$world/W-IR12.tsv" \
      --down "$stage/down" \
      --catalog-audit "$tests/concurrency/acl.py" \
      --expect "$docs/expected-acl-ir12.json" \
      --tests "${3:-$here/tests/functional}" \
      --cleanup
    ;;
  *) echo "Unknown world: $mode" >&2; exit 2 ;;
esac
