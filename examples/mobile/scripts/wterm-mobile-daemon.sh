#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "$0")/.." && pwd)"
LOG_DIR="${HOME}/.wterm-mobile/logs"
read_config() {
  cd "$ROOT_DIR"
  node --import tsx <<'EOF'
import {
  DEFAULT_DAEMON_HOST,
  DEFAULT_DAEMON_PORT,
  DEFAULT_DAEMON_SESSION_NAME,
} from './src/lib/mobile-config.ts';

console.log(`HOST=${DEFAULT_DAEMON_HOST}`);
console.log(`PORT=${DEFAULT_DAEMON_PORT}`);
console.log(`SESSION_NAME=${DEFAULT_DAEMON_SESSION_NAME}`);
EOF
}

eval "$(read_config)"

usage() {
  cat <<'EOF'
Usage:
  ./scripts/wterm-mobile-daemon.sh start
  ./scripts/wterm-mobile-daemon.sh status
  ./scripts/wterm-mobile-daemon.sh stop
  ./scripts/wterm-mobile-daemon.sh restart

Behavior:
  - starts local tmux bridge in a dedicated tmux daemon session
  - default listen address comes from src/lib/mobile-config.ts
EOF
}

status() {
  if tmux has-session -t "$SESSION_NAME" 2>/dev/null; then
    echo "wterm-mobile daemon running: session=${SESSION_NAME} host=${HOST} port=${PORT}"
    return 0
  fi

  echo "wterm-mobile daemon not running (${PORT})"
  return 1
}

start() {
  mkdir -p "$LOG_DIR"
  local timestamp log_file
  timestamp="$(date +%Y%m%d-%H%M%S)"
  log_file="${LOG_DIR}/tmux-bridge-${PORT}-${timestamp}.log"

  if tmux has-session -t "$SESSION_NAME" 2>/dev/null; then
    echo "wterm-mobile daemon already running: session=${SESSION_NAME} host=${HOST} port=${PORT}"
    echo "log dir: ${LOG_DIR}"
    return 0
  fi

  cd "$ROOT_DIR"
  chmod +x node_modules/node-pty/prebuilds/darwin-*/spawn-helper 2>/dev/null || true

  tmux new-session -d -s "$SESSION_NAME" \
    "cd '$ROOT_DIR' && env -u TMUX -u TMUX_PANE HOST='$HOST' PORT='$PORT' WTERM_MOBILE_AUTH_TOKEN='${WTERM_MOBILE_AUTH_TOKEN:-}' ./node_modules/.bin/tsx src/server/server.ts >>'$log_file' 2>&1"

  echo "wterm-mobile daemon started"
  echo "session=${SESSION_NAME}"
  echo "host=${HOST}"
  echo "port=${PORT}"
  echo "log=${log_file}"
}

stop() {
  if ! tmux has-session -t "$SESSION_NAME" 2>/dev/null; then
    echo "wterm-mobile daemon not running (${PORT})"
    return 0
  fi

  tmux kill-session -t "$SESSION_NAME"
  echo "wterm-mobile daemon stopped: session=${SESSION_NAME}"
}

cmd="${1:-}"
if [[ "$cmd" == "--" ]]; then
  shift
  cmd="${1:-}"
fi

case "$cmd" in
  start) start ;;
  status) status ;;
  stop) stop ;;
  restart)
    stop
    start
    ;;
  ""|-h|--help|help)
    usage
    ;;
  *)
    echo "unknown command: $cmd" >&2
    usage >&2
    exit 1
    ;;
esac
