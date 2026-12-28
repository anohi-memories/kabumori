#!/usr/bin/env zsh
set -eu
cd "${0:A:h}/../../../.."
export GIT_NO_LAZY_FETCH=1
exec zsh docs/postona/m9/manual-quota/offline.sh python3 -I -B supabase/candidates/postona_account_identity_guard/tests/check.py
