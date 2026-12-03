#!/bin/sh
# Reopens Chrome with Instagram Direct when something (e.g. the overnight macOS update) closed it.
# macOS only. Run it every 5 min (scripts/install-macos.sh --watchdog sets that up).
# Pause it: touch .watchdog-off in this folder   Resume: rm .watchdog-off

DIR="$(cd "$(dirname "$0")" && pwd)"
LOG="$DIR/watchdog.log"
MISSING="$DIR/.chrome-missing"

[ -e "$DIR/.watchdog-off" ] && exit 0

if pgrep -xq "Google Chrome"; then
  rm -f "$MISSING"
  exit 0
fi

# Wait for a second check in a row, so a quick manual restart of Chrome isn't interrupted.
if [ ! -e "$MISSING" ]; then
  touch "$MISSING"
  exit 0
fi
rm -f "$MISSING"

echo "$(date '+%F %T') Chrome was closed, reopening Instagram" >> "$LOG"
open -na "Google Chrome" --args \
  --disable-backgrounding-occluded-windows \
  --disable-renderer-backgrounding \
  --disable-background-timer-throttling \
  "https://www.instagram.com/direct/inbox/"
