#!/bin/sh
# Container command dispatcher.
#
# No arguments (or a leading option) starts the bridge with the default CMD.
# Any explicit command, such as `freebuff login`, `freebuff doctor`, or `sh`,
# is executed as-is so one-off Compose commands work without overriding the
# image entrypoint.
set -eu

if [ "$#" -eq 0 ]; then
  set -- node dist/index.js
else
  case "$1" in
    -*) set -- node dist/index.js "$@" ;;
  esac
fi

exec "$@"
