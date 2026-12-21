#!/bin/sh
set -eu

fail() {
  printf 'error: POSTONA embedded Simulator QA: %s\n' "$1" >&2
  exit 1
}

[ "${PLATFORM_NAME:-}" = iphonesimulator ] &&
  [ "${CONFIGURATION:-}" = PostonaQADebug ] &&
  [ "${CODE_SIGNING_ALLOWED:-}" = NO ] &&
  [ "${CODE_SIGNING_REQUIRED:-}" = NO ] &&
  [ "${POSTONA_QA_TARGET:-}" = g1-consent-history-offline ] &&
  [ "${POSTONA_QA_SOURCE_TREE:-}" = 2757b689132d0faacdd23e33befa32fe565d6c4f ] &&
  [ "${POSTONA_QA_SOURCE_HEAD:-}" = e33f8dc736e1d52785521c647c13cef882e8f310 ] ||
  fail 'dedicated unsigned Simulator configuration and fixed QA tree required'

expected=${POSTONA_QA_JS_BUNDLE_SHA256:-}
case "$expected" in ''|*[!0123456789abcdef]*) fail 'a lowercase SHA-256 from the QA bundle receipt is required' ;; esac
[ "${#expected}" -eq 64 ] || fail 'a 64-character SHA-256 from the QA bundle receipt is required'

case "${PROJECT_DIR:-}" in /*) ;; *) fail 'absolute project directory required' ;; esac
case "${TARGET_BUILD_DIR:-}" in /*) ;; *) fail 'absolute build directory required' ;; esac
case "${DERIVED_FILE_DIR:-}" in /*) ;; *) fail 'absolute derived directory required' ;; esac
case "${UNLOCALIZED_RESOURCES_FOLDER_PATH:-}" in
  ''|.*|*/*) fail 'application resource folder required' ;;
  *.app) ;;
  *) fail 'application resource folder required' ;;
esac

staging="$PROJECT_DIR/.postona-qa"
bundle="$staging/main.jsbundle"
[ -d "$staging" ] && [ ! -L "$staging" ] &&
  [ -f "$bundle" ] && [ ! -L "$bundle" ] && [ -r "$bundle" ] && [ -s "$bundle" ] ||
  fail 'verified local input .postona-qa/main.jsbundle is missing or unreadable'
receipt="$staging/bundle.receipt"
[ -f "$receipt" ] && [ ! -L "$receipt" ] && [ -r "$receipt" ] ||
  fail 'local bundle receipt is missing or unreadable'
write_receipt() {
  printf 'head=%s\ntree=%s\nentry=%s\nsha256=%s\n' 'e33f8dc736e1d52785521c647c13cef882e8f310' '2757b689132d0faacdd23e33befa32fe565d6c4f' 'qa/initial-consent/simulator-entry.js' "$expected"
}
write_receipt | /usr/bin/cmp -s - "$receipt" ||
  fail 'bundle receipt must bind the authorized digest to the fixed QA head, tree and entry'
resources="$TARGET_BUILD_DIR/$UNLOCALIZED_RESOURCES_FOLDER_PATH"
[ -d "$resources" ] && [ ! -L "$resources" ] || fail 'application resource folder is unavailable'
dest="$resources/main.jsbundle"
[ ! -L "$dest" ] && { [ ! -e "$dest" ] || [ -f "$dest" ]; } ||
  fail 'unexpected existing destination for main.jsbundle'

receipt_dest="$resources/postona-qa-bundle.receipt"
[ ! -L "$receipt_dest" ] && { [ ! -e "$receipt_dest" ] || [ -f "$receipt_dest" ]; } ||
  fail 'unexpected existing destination for the bundle receipt'
temp="$DERIVED_FILE_DIR/postona-qa-verified.jsbundle"
temp_receipt="$DERIVED_FILE_DIR/postona-qa-verified.receipt"
# Reserve each QA scratch file without following a pre-existing entry.
[ ! -L "$temp" ] && (set -C; : > "$temp") 2>/dev/null || fail 'QA scratch file is unavailable'
trap '/bin/rm -f "$temp"' EXIT
[ ! -L "$temp_receipt" ] && (set -C; : > "$temp_receipt") 2>/dev/null || fail 'QA receipt scratch file is unavailable'
trap '/bin/rm -f "$temp" "$temp_receipt"' EXIT
write_receipt > "$temp_receipt" || fail 'cannot stage the verified QA receipt'
/bin/cp "$bundle" "$temp" || fail 'local bundle copy failed'
[ -s "$temp" ] || fail 'the copied local QA bundle is empty'
actual=$(/usr/bin/shasum -a 256 "$temp") || fail 'cannot hash the copied QA bundle'
[ "${actual%% *}" = "$expected" ] || fail 'local bundle SHA-256 does not match its receipt'
/bin/mv -f "$temp" "$dest" || fail 'cannot embed the verified QA bundle'
/bin/mv -f "$temp_receipt" "$receipt_dest" || fail 'cannot embed the verified QA receipt'
