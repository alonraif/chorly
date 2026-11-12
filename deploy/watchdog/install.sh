#!/bin/bash
# Installs (or reinstalls) the Chorly watchdog as a launchd agent for the signed-in user.
# Uninstall: launchctl bootout gui/$(id -u)/me.chorly.watchdog && rm ~/Library/LaunchAgents/me.chorly.watchdog.plist
set -euo pipefail

LABEL=me.chorly.watchdog
SCRIPT="$(cd "$(dirname "$0")" && pwd)/chorly-watchdog.sh"
PLIST="$HOME/Library/LaunchAgents/$LABEL.plist"

chmod +x "$SCRIPT"
cat > "$PLIST" <<EOF
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key><string>$LABEL</string>
  <key>ProgramArguments</key><array><string>$SCRIPT</string></array>
  <key>StartInterval</key><integer>120</integer>
  <key>RunAtLoad</key><true/>
  <key>StandardErrorPath</key><string>$HOME/Library/Logs/chorly-watchdog.log</string>
</dict>
</plist>
EOF

launchctl bootout "gui/$(id -u)/$LABEL" 2>/dev/null || true
launchctl bootstrap "gui/$(id -u)" "$PLIST"
echo "Installed $LABEL: checks every 2 minutes, log in ~/Library/Logs/chorly-watchdog.log"
