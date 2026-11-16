#!/usr/bin/env bash
# Bring the demo up for a live session: Cloudflare quick tunnel, then backend, then sync to Twilio.
#
#   scripts/dev.sh               start tunnel + backend, wait until reachable through the tunnel, run sync_all
#   scripts/dev.sh --no-tunnel   reuse the PUBLIC_BASE_URL already in backend/.env (named tunnel, or a rerun)
#   scripts/dev.sh --stop        stop what this script started (pid files in .run/)
#   WEB=0 scripts/dev.sh         skip the web console (otherwise: production build, then next start on WEB_PORT, default 3200)
#
# Order matters: the tunnel URL must be in backend/.env BEFORE uvicorn starts, because webhook
# signature validation rebuilds the signed URL from PUBLIC_BASE_URL at request time. Quick-tunnel
# URLs change on every run. There is deliberately no --reload: start once, do not reload on the day.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
RUN="$ROOT/.run"
ENVF="$ROOT/backend/.env"
PY="$ROOT/backend/.venv/bin/python"
mkdir -p "$RUN"

alive() { [ -f "$1" ] && kill -0 "$(cat "$1")" 2>/dev/null; }
stop_one() {
  if alive "$RUN/$1.pid"; then kill "$(cat "$RUN/$1.pid")" 2>/dev/null && echo "stopped $1"; fi
  rm -f "$RUN/$1.pid"
}
env_get() { grep -E "^$1=" "$ENVF" 2>/dev/null | tail -1 | cut -d= -f2- | tr -d '"' || true; }

TUNNEL=1
case "${1:-}" in
  --stop) stop_one web; stop_one backend; stop_one tunnel; exit 0 ;;
  --no-tunnel) TUNNEL=0 ;;
  "") ;;
  *) echo "usage: scripts/dev.sh [--no-tunnel|--stop]"; exit 2 ;;
esac
[ -f "$ENVF" ] || { echo "backend/.env is missing"; exit 1; }

PORT="$(env_get PORT)"; PORT="${PORT:-8200}"

stop_one backend  # a rerun replaces the old backend so it reads the new PUBLIC_BASE_URL
if [ "$TUNNEL" = 1 ]; then
  stop_one tunnel
  nohup cloudflared tunnel --no-autoupdate --url "http://localhost:$PORT" > "$RUN/tunnel.log" 2>&1 &
  echo $! > "$RUN/tunnel.pid"
  URL=""
  for _ in $(seq 1 40); do
    URL="$(grep -oE 'https://[a-z0-9-]+\.trycloudflare\.com' "$RUN/tunnel.log" | head -1 || true)"
    [ -n "$URL" ] && break
    sleep 1
  done
  [ -n "$URL" ] || { echo "tunnel did not print a URL; see .run/tunnel.log"; exit 1; }
  "$PY" -c "import sys; sys.path.insert(0, sys.argv[1]); import common; common.set_env('PUBLIC_BASE_URL', sys.argv[2])" "$ROOT/scripts" "$URL"
else
  URL="$(env_get PUBLIC_BASE_URL)"
  case "$URL" in https://*) ;; *) echo "PUBLIC_BASE_URL in backend/.env is not an https URL"; exit 1 ;; esac
fi
echo "PUBLIC_BASE_URL=$URL (written to backend/.env before the backend starts)"

# `;` not `&&` before the background job, so $! is uvicorn's pid and not a subshell's.
(cd "$ROOT/backend"; nohup "$PY" -m uvicorn app.main:app --port "$PORT" --timeout-graceful-shutdown 2 > "$RUN/backend.log" 2>&1 & echo $! > "$RUN/backend.pid")
for _ in $(seq 1 30); do
  curl -fsS "http://localhost:$PORT/health" >/dev/null 2>&1 && break
  sleep 1
done
curl -fsS "http://localhost:$PORT/health" >/dev/null || { echo "backend did not answer on :$PORT; see .run/backend.log"; exit 1; }
echo "backend up on :$PORT"

# A new quick-tunnel hostname took about 40 s to resolve in earlier runs.
echo "waiting for $URL/health (up to 150 s)"
for _ in $(seq 1 75); do
  curl -fsS --max-time 4 "$URL/health" >/dev/null 2>&1 && { echo "reachable through the tunnel"; break; }
  sleep 2
done
curl -fsS --max-time 4 "$URL/health" >/dev/null || { echo "$URL/health never answered; see .run/tunnel.log"; exit 1; }

"$PY" "$ROOT/scripts/sync_all.py" || echo "sync_all reported failures above; fix them, then rerun scripts/sync_all.py"
# The HTTP-widget and ConversationRelay-widget flows carry the public URL in their definitions.
"$PY" "$ROOT/twilio/studio/build_flows.py" --apply | grep -E "updated|created|rejected" || echo "Studio flows were not republished; run twilio/studio/build_flows.py --apply"

# The console: a production build, so there is no dev overlay on a screen-share and nothing hot-reloads.
if [ "${WEB:-1}" = 1 ]; then
  WEB_PORT="${WEB_PORT:-3200}"
  stop_one web
  echo "building the web console (about a minute)"
  (cd "$ROOT/web" && NEXT_PUBLIC_API_BASE="http://localhost:$PORT" npm run build > "$RUN/web-build.log" 2>&1) \
    || { echo "web build failed; see .run/web-build.log"; exit 1; }
  (cd "$ROOT/web"; nohup npx next start -p "$WEB_PORT" > "$RUN/web.log" 2>&1 & echo $! > "$RUN/web.pid")
  for _ in $(seq 1 30); do curl -fsS -o /dev/null "http://localhost:$WEB_PORT/twilio/live" && break; sleep 1; done
  echo "console: http://localhost:$WEB_PORT/twilio/live"
fi
echo "backend pid $(cat "$RUN/backend.pid"), web pid $(cat "$RUN/web.pid" 2>/dev/null || echo none), tunnel pid $( [ "$TUNNEL" = 1 ] && cat "$RUN/tunnel.pid" || echo none ). Logs in .run/. Stop with scripts/dev.sh --stop"
