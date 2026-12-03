#!/bin/sh
# macOS: start the Insta Joker server at login (launchd), optionally also the Chrome watchdog.
#   scripts/install-macos.sh              server only
#   scripts/install-macos.sh --watchdog   server + watchdog (reopens Chrome if it was closed)
#   scripts/install-macos.sh --uninstall  remove both
set -e
DIR="$(cd "$(dirname "$0")/.." && pwd)"
AGENTS="$HOME/Library/LaunchAgents"
SERVER_LABEL="local.insta-joker.server"
WATCHDOG_LABEL="local.insta-joker.watchdog"
mkdir -p "$AGENTS"

unload() { launchctl bootout "gui/$(id -u)/$1" 2>/dev/null || true; rm -f "$AGENTS/$1.plist"; }

if [ "$1" = "--uninstall" ]; then
  unload "$SERVER_LABEL"; unload "$WATCHDOG_LABEL"
  echo "Removed."; exit 0
fi

NODE="$(command -v node || true)"
[ -n "$NODE" ] || { echo "node not found in PATH — install Node.js 18+ first"; exit 1; }

unload "$SERVER_LABEL"
cat > "$AGENTS/$SERVER_LABEL.plist" <<PLIST
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>Label</key><string>$SERVER_LABEL</string>
  <key>ProgramArguments</key><array><string>$NODE</string><string>$DIR/server/server.js</string></array>
  <key>WorkingDirectory</key><string>$DIR/server</string>
  <key>RunAtLoad</key><true/>
  <key>KeepAlive</key><true/>
  <key>ThrottleInterval</key><integer>10</integer>
  <key>StandardOutPath</key><string>$DIR/server/server.log</string>
  <key>StandardErrorPath</key><string>$DIR/server/server.log</string>
</dict></plist>
PLIST
launchctl bootstrap "gui/$(id -u)" "$AGENTS/$SERVER_LABEL.plist"
echo "Server installed: starts at login, log in server/server.log"

if [ "$1" = "--watchdog" ]; then
  unload "$WATCHDOG_LABEL"
  cat > "$AGENTS/$WATCHDOG_LABEL.plist" <<PLIST
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>Label</key><string>$WATCHDOG_LABEL</string>
  <key>ProgramArguments</key><array><string>/bin/sh</string><string>$DIR/watchdog.sh</string></array>
  <key>StartInterval</key><integer>300</integer>
</dict></plist>
PLIST
  launchctl bootstrap "gui/$(id -u)" "$AGENTS/$WATCHDOG_LABEL.plist"
  echo "Watchdog installed: checks Chrome every 5 min (pause: touch $DIR/.watchdog-off)"
fi
