#!/bin/sh
# Opens a separate Chrome window with a DevTools endpoint, so a live Classroom
# page can be inspected from the terminal while you reproduce a problem.
#
#   sh tools/debug-chrome.sh
#
# It uses its own profile in .chrome-debug-profile/, so your everyday Chrome
# window and its tabs are left alone. The first time, load this folder as an
# unpacked extension in the window that opens (chrome://extensions ->
# Developer mode -> Load unpacked) and sign in to Classroom. That profile keeps
# both, so later runs only need the window.
#
# The endpoint is http://127.0.0.1:9222. Read expressions from any open tab:
#
#   node tools/cdp-eval.mjs "document.title"
#
# Requires Chrome to be fully quit? No: a separate user-data-dir means this
# instance runs alongside your normal one.
set -eu
cd "$(dirname "$0")/.."

CHROME="${CHROME:-/Applications/Google Chrome.app/Contents/MacOS/Google Chrome}"
PORT="${CPP_DEBUG_PORT:-9222}"
PROFILE="${CPP_DEBUG_PROFILE:-$PWD/.chrome-debug-profile}"

mkdir -p "$PROFILE"

echo "Debug profile: $PROFILE"
echo "DevTools endpoint: http://127.0.0.1:$PORT"
echo "First run: chrome://extensions -> Developer mode -> Load unpacked -> $PWD"
echo "Then sign in to Classroom and reproduce the problem. Leave this window open."

exec "$CHROME" \
  --remote-debugging-port="$PORT" \
  --user-data-dir="$PROFILE" \
  --no-first-run \
  --no-default-browser-check \
  --disable-features=Translate \
  "chrome://extensions/" \
  "https://classroom.google.com/"
