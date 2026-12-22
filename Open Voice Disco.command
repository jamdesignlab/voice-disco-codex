#!/bin/zsh
set -eu
cd "${0:A:h}"
export PATH="/opt/homebrew/bin:/usr/local/bin:$PATH"
if ! command -v node >/dev/null; then
  print "Voice Disco needs Node.js 22.22 or later. Nothing was installed."
  exit 1
fi
exec node server/launch.mjs
