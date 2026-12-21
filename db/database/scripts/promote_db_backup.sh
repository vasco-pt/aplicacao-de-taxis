#!/usr/bin/env bash
# Promotes mongo-backup to writable primary when possible.
# It uses MongoDB election commands and never recreates or deletes data.
set -euo pipefail

BACKUP="mongo-backup"
PRIMARY_NAME="mongo-primary"
DATA_NODES=("mongo-primary" "mongo-backup")

log() { printf '[%s] %s\n' "$(date '+%H:%M:%S')" "$*"; }
warn() { printf '[%s] Warning: %s\n' "$(date '+%H:%M:%S')" "$*" >&2; }
fail() { printf '[%s] Error: %s\n' "$(date '+%H:%M:%S')" "$*" >&2; exit 1; }

require_command() {
  command -v "$1" >/dev/null 2>&1 || fail "Required command not found: $1"
}

container_exists() {
  docker inspect "$1" >/dev/null 2>&1
}

container_is_running() {
  [[ "$(docker inspect --format '{{.State.Running}}' "$1" 2>/dev/null || echo false)" == "true" ]]
}

mongo_eval() {
  local node="$1"
  local script="$2"
  docker exec "$node" mongosh --quiet --eval "$script" 2>/dev/null || true
}

is_writable_primary() {
  local node="$1"
  local result

  result="$(mongo_eval "$node" 'try { print(db.hello().isWritablePrimary ? "yes" : "no"); } catch (e) { print("no"); }')"
  [[ "$result" == "yes" ]]
}

find_current_primary() {
  local node
  for node in "${DATA_NODES[@]}"; do
    if container_is_running "$node" && is_writable_primary "$node"; then
      printf '%s\n' "$node"
      return 0
    fi
  done
  return 1
}

show_rs_status() {
  mongo_eval "$BACKUP" '
    try {
      const s = rs.status();
      print("Replica set: " + s.set);
      s.members.forEach((m) => print("  " + m.name + " -> " + m.stateStr));
    } catch (e) {
      print("rs.status() unavailable: " + e.message);
    }
  '
}

backup_is_valid_secondary_or_primary() {
  local state
  state="$(mongo_eval "$BACKUP" '
    try {
      const h = db.hello();
      if (h.isWritablePrimary) print("PRIMARY");
      else if (h.secondary) print("SECONDARY");
      else print("OTHER");
    } catch (e) {
      print("OTHER");
    }
  ')"
  [[ "$state" == "PRIMARY" || "$state" == "SECONDARY" ]]
}

step_down_current_primary() {
  local primary="$1"

  log "Forcing election by stepping down current primary: $primary"
  mongo_eval "$primary" '
    try {
      db.adminCommand({ replSetStepDown: 60, force: true });
      print("stepDown sent");
    } catch (e) {
      print("stepDown result: " + e.message);
    }
  ' >/dev/null
}

step_up_backup() {
  log "Requesting stepUp on $BACKUP..."
  mongo_eval "$BACKUP" '
    try {
      rs.stepUp();
      print("stepUp sent");
    } catch (e) {
      print("stepUp result: " + e.message);
    }
  ' >/dev/null
}

wait_for_backup_primary() {
  for _ in $(seq 1 30); do
    sleep 2
    if is_writable_primary "$BACKUP"; then
      return 0
    fi
  done
  return 1
}

main() {
  require_command docker

  container_exists "$BACKUP" || fail "$BACKUP does not exist. Run ./scripts/create_db_backup.sh first."
  container_is_running "$BACKUP" || fail "$BACKUP is not running. Run ./scripts/create_db_backup.sh first."
  backup_is_valid_secondary_or_primary || fail "$BACKUP is not a valid PRIMARY/SECONDARY member of rs0."

  log "=== State before DB backup promotion ==="
  docker ps -a --filter "name=mongo" --format 'table {{.Names}}\t{{.Status}}'
  show_rs_status

  if is_writable_primary "$BACKUP"; then
    log "$BACKUP is already writable primary. Nothing to do."
    exit 0
  fi

  local current_primary
  current_primary="$(find_current_primary || true)"

  if [[ -n "$current_primary" && "$current_primary" != "$BACKUP" ]]; then
    if [[ "$current_primary" == "$PRIMARY_NAME" ]]; then
      warn "$PRIMARY_NAME is still running as primary. For a clean failure demo, run ./scripts/kill_db_primary.sh first."
    fi
    step_down_current_primary "$current_primary"
  else
    warn "No writable primary detected. Trying direct stepUp on $BACKUP."
  fi

  if ! wait_for_backup_primary; then
    step_up_backup
  fi

  if ! wait_for_backup_primary; then
    log "=== State after failed DB backup promotion ==="
    docker ps -a --filter "name=mongo" --format 'table {{.Names}}\t{{.Status}}'
    show_rs_status
    fail "$BACKUP was not promoted within the timeout."
  fi

  log "=== State after DB backup promotion ==="
  docker ps -a --filter "name=mongo" --format 'table {{.Names}}\t{{.Status}}'
  show_rs_status
  log "Promotion completed: $BACKUP is writable primary."
}

main "$@"
