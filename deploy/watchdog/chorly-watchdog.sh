#!/bin/bash
# Run every couple of minutes by launchd (see install.sh). Docker Desktop sometimes comes back from a
# restart or wake with published ports answering only on localhost ("rejected connection ... on
# fallback listener for loopback" in its monitor.log). Then the site is down for everyone else while
# it still works on this Mac. Recreating the caddy container makes Docker bind 80/443 again.
#
# Rule: localhost answers but this Mac's LAN address doesn't, twice in a row → recreate caddy.
# Any HTTP status counts as an answer (a 502 is an app problem, not a port problem).

set -u
export PATH="/usr/local/bin:/Applications/Docker.app/Contents/Resources/bin:/usr/bin:/bin:/usr/sbin:/sbin"

DIR="$(cd "$(dirname "$0")/../.." && pwd)"
STATE="${TMPDIR:-/tmp}/chorly-watchdog"
LOG="$HOME/Library/Logs/chorly-watchdog.log"
COOLDOWN=600 # seconds between two caddy recreates

mkdir -p "$STATE"
log() { echo "$(date '+%F %T') $*" >> "$LOG"; }

# Keep the log small.
if [ -f "$LOG" ] && [ "$(wc -l < "$LOG")" -gt 2000 ]; then
  tail -n 1000 "$LOG" > "$LOG.tmp" && mv "$LOG.tmp" "$LOG"
fi

DOMAIN="$(grep -E '^DOMAIN=' "$DIR/.env" | cut -d= -f2- | tr -d '"'"'"' ')"
[ -n "$DOMAIN" ] || { log "no DOMAIN in $DIR/.env"; exit 0; }

IFACE="$(route -n get default 2>/dev/null | awk '/interface:/{print $2}')"
LAN_IP="$(ipconfig getifaddr "$IFACE" 2>/dev/null)"
[ -n "$LAN_IP" ] || exit 0 # no network right now; nothing to fix from here

# Prints the HTTP status, or 000 when the connection fails.
probe() { curl -sk -m 8 -o /dev/null -w '%{http_code}' --resolve "$DOMAIN:443:$1" "https://$DOMAIN/"; }

lan="$(probe "$LAN_IP")"
if [ "$lan" != "000" ]; then
  [ -f "$STATE/fails" ] && log "ok again via $LAN_IP ($lan)"
  rm -f "$STATE/fails"
  exit 0
fi

local_="$(probe 127.0.0.1)"
if [ "$local_" = "000" ]; then
  # Caddy or Docker itself is down; restart policies and Docker Desktop handle that, not us.
  log "down on localhost too (Docker or caddy not running), leaving it"
  rm -f "$STATE/fails"
  exit 0
fi

fails=$(( $(cat "$STATE/fails" 2>/dev/null || echo 0) + 1 ))
echo "$fails" > "$STATE/fails"
log "LAN $LAN_IP gets no answer but localhost does ($local_), check $fails"
[ "$fails" -ge 2 ] || exit 0

last=$(cat "$STATE/last_fix" 2>/dev/null || echo 0)
now=$(date +%s)
if [ $(( now - last )) -lt $COOLDOWN ]; then
  log "recreated caddy $(( now - last ))s ago, waiting before trying again"
  exit 0
fi

echo "$now" > "$STATE/last_fix"
log "recreating caddy"
cd "$DIR" && docker compose up -d --force-recreate --no-deps caddy >> "$LOG" 2>&1
sleep 5
log "after recreate: LAN $(probe "$LAN_IP")"
