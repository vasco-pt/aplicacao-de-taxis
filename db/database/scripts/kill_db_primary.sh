#!/usr/bin/env bash
# Stops the MongoDB node that is currently writable primary.
# It preserves containers and volumes, allowing failover to be observed safely.
set -euo pipefail

DATA_NODES=("mongo-primary" "mongo-backup")
ARBITER="mongo-arbiter"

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

is_writable_primary() {
  local node="$1"
  local result

  result="$(docker exec "$node" mongosh --quiet --eval '
    try { print(db.hello().isWritablePrimary ? "yes" : "no"); } catch (e) { print("no"); }
  ' 2>/dev/null || echo no)"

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
  local node
  for node in "${DATA_NODES[@]}" "$ARBITER"; do
    if container_is_running "$node"; then
      docker exec "$node" mongosh --quiet --eval '
        try {
          const s = rs.status();
          print("Replica set: " + s.set);
          s.members.forEach((m) => print("  " + m.name + " -> " + m.stateStr));
        } catch (e) {
          print("rs.status() unavailable: " + e.message);
        }
      ' 2>/dev/null || true
      return 0
    fi
  done

  warn "No Mongo container is running to query replica set status."
}

wait_for_new_primary() {
  local old_primary="$1"
  local new_primary

  log "Waiting for another node to become primary..."
  for _ in $(seq 1 30); do
    sleep 2
    new_primary="$(find_current_primary || true)"
    if [[ -n "$new_primary" && "$new_primary" != "$old_primary" ]]; then
      log "New primary elected: $new_primary"
      return 0
    fi
  done

  return 1
}

main() {
  require_command docker

  local node
  for node in "${DATA_NODES[@]}"; do
    container_exists "$node" || fail "Required Mongo container does not exist: $node"
  done

  log "=== State before simulated DB primary failure ==="
  docker ps -a --filter "name=mongo" --format 'table {{.Names}}\t{{.Status}}'
  show_rs_status

  local primary
  primary="$(find_current_primary || true)"
  [[ -n "$primary" ]] || fail "No writable primary was detected. Aborting without stopping any container."

  log "Stopping current primary: $primary"
  log "Volumes are preserved; this uses docker stop, not docker rm."
  docker stop "$primary" >/dev/null

  if ! wait_for_new_primary "$primary"; then
    warn "No replacement primary detected within 60 seconds. Check manually with: docker exec mongo-backup mongosh --eval 'rs.status()'"
  fi

  log "=== State after simulated DB primary failure ==="
  docker ps -a --filter "name=mongo" --format 'table {{.Names}}\t{{.Status}}'
  show_rs_status

  log "Simulated primary failure completed."
  log "To restore the stopped node: docker start $primary"
}

main "$@"
