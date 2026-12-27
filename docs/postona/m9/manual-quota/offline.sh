#!/bin/zsh
set -eu
export DENO_DIR="$HOME/Developer/postona-deno-cache" DENO_NO_UPDATE_CHECK=1 PYTHONDONTWRITEBYTECODE=1
exec sandbox-exec -p '(version 1)(allow default)(deny network*)(allow network* (local unix-socket)(remote unix-socket))(deny file-read* file-write* (regex #"/[.]env($|[.])"))' "$@"
