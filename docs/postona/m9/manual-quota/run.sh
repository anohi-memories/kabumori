#!/bin/zsh
# Sequential H1 regression, from the repository root. Never install dependencies here.
set -eu
umask 077
here=${0:A:h}
cd "$here/../../../.."
export GIT_OPTIONAL_LOCKS=0
: "${H1_LOCAL_PG:?Set H1_LOCAL_PG to the existing offline driver directory}"
test -f "$H1_LOCAL_PG/pg/package.json"
test -d "$HOME/Developer/postona-deno-cache"
output="$HOME/Developer/postona-pg17-runs"
test -d "$output"
test ! -L "$output"
label=h1-manual-quota-$(TZ=Asia/Tokyo date +%Y%m%d-%H%M%S)-$$
scratch="$output/$label"
print -r -- "H1 evidence $label"
exec "$here/offline.sh" python3 -B -I "$here/run.py" "$scratch"
