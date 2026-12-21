#!/usr/bin/env bash
# Starts the MongoDB primary container used by the PTIR replica set.
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
COMPONENT_ROOT="$(cd "$SCRIPT_DIR/.." && pwd)"
DATABASE_FILE="$COMPONENT_ROOT/docker-compose.yml"
CONTAINER_NAME="mongo-primary"

log() { printf '[%s] %s\n' "$(date '+%H:%M:%S')" "$*"; }
warn() { printf '[%s] Warning: %s\n' "$(date '+%H:%M:%S')" "$*" >&2; }
fail() { printf '[%s] Error: %s\n' "$(date '+%H:%M:%S')" "$*" >&2; exit 1; }

require_command() { command -v "$1" >/dev/null 2>&1 || fail "Required command not found: $1"; }
compose() { docker compose -f "$DATABASE_FILE" "$@"; }
container_exists() { docker inspect "$1" >/dev/null 2>&1; }
container_is_running() { [[ "$(docker inspect --format '{{.State.Running}}' "$1" 2>/dev/null || echo false)" == "true" ]]; }
container_health() { docker inspect --format '{{if .State.Health}}{{.State.Health.Status}}{{else}}{{.State.Status}}{{end}}' "$1" 2>/dev/null || true; }

wait_for_healthy() {
  local name="$1"
  log "Waiting for $name to become healthy..."
  for _ in $(seq 1 30); do
    case "$(container_health "$name")" in
      healthy) return 0 ;;
      unhealthy|dead|exited) docker logs --tail 40 "$name" >&2 || true; return 1 ;;
    esac
    sleep 3
  done
  docker logs --tail 40 "$name" >&2 || true
  return 1
}

print_container_state() {
  docker ps -a --filter "name=^/${CONTAINER_NAME}$" --format 'table {{.Names}}\t{{.Status}}\t{{.Networks}}'
}

main() {
  require_command docker
  [[ -f "$DATABASE_FILE" ]] || fail "Compose file not found: $DATABASE_FILE"

  if container_exists "$CONTAINER_NAME"; then
    if container_is_running "$CONTAINER_NAME"; then
      wait_for_healthy "$CONTAINER_NAME" || fail "$CONTAINER_NAME is running but not healthy."
      log "$CONTAINER_NAME is already running and healthy."
      print_container_state
      exit 0
    fi
    log "$CONTAINER_NAME exists but is stopped. Starting it..."
    docker start "$CONTAINER_NAME" >/dev/null
    wait_for_healthy "$CONTAINER_NAME" || fail "$CONTAINER_NAME did not become healthy after start."
    print_container_state
    exit 0
  fi

  log "Creating and starting $CONTAINER_NAME through Docker Compose..."
  compose up -d --no-deps "$CONTAINER_NAME"
  wait_for_healthy "$CONTAINER_NAME" || fail "$CONTAINER_NAME did not become healthy."

  log "$CONTAINER_NAME is ready."
  print_container_state

  cat <<'EOF'
Next step for a full replica set:
  ./scripts/create_db_backup.sh
EOF
}

main "$@"