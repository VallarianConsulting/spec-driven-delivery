#!/bin/sh
# Run a command under Xvfb when there is no DISPLAY (headless browsers are banned;
# the tests launch HEADED Chrome, which needs a display).
if [ -z "$DISPLAY" ]; then
  command -v xvfb-run >/dev/null 2>&1 || { echo "xvfb-run not found: install xvfb (headless browsers are banned)" >&2; exit 127; }
  exec xvfb-run -a "$@"
fi
exec "$@"
