#!/usr/bin/env bash
# Starts the MongoDB backup/secondary node and completes rs0 initialization.
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
COMPONENT_ROOT="$(cd "$SCRIPT_DIR/.." && pwd)"
DATABASE_FILE="$COMPONENT_ROOT/docker-compose.yml"

PRIMARY="mongo-primary"
BACKUP="mongo-backup"
ARBITER="mongo-arbiter"
INIT="mongo-init"
PRIMARY_REPLICA_HOST="${MONGO_PRIMARY_REPLICA_HOST:-mongo-primary:27017}"
BACKUP_REPLICA_HOST="${MONGO_BACKUP_REPLICA_HOST:-mongo-backup:27017}"
ARBITER_REPLICA_HOST="${MONGO_ARBITER_REPLICA_HOST:-mongo-arbiter:27017}"

log() { printf '[%s] %s\n' "$(date '+%H:%M:%S')" "$*"; }
fail() { printf '[%s] Error: %s\n' "$(date '+%H:%M:%S')" "$*" >&2; exit 1; }

require_command() { command -v "$1" >/dev/null 2>&1 || fail "Required command not found: $1"; }
compose() { docker compose -f "$DATABASE_FILE" "$@"; }
container_is_running() { [[ "$(docker inspect --format '{{.State.Running}}' "$1" 2>/dev/null || echo false)" == "true" ]]; }
container_health() { docker inspect --format '{{if .State.Health}}{{.State.Health.Status}}{{else}}{{.State.Status}}{{end}}' "$1" 2>/dev/null || true; }

wait_for_healthy() {
  local name="$1"
  log "Waiting for $name to become healthy..."
  for _ in $(seq 1 30); do
    case "$(container_health "$name")" in
      healthy) return 0 ;;
      unhealthy|dead|exited) return 1 ;;
    esac
    sleep 3
  done
  return 1
}

wait_for_running() {
  local name="$1"
  log "Waiting for $name to be running..."
  for _ in $(seq 1 20); do
    if container_is_running "$name"; then return 0; fi
    sleep 2
  done
  return 1
}

run_mongo_init() {
  log "Running $INIT to initialize or validate replica set rs0..."
  compose up --force-recreate --no-deps "$INIT"
}

get_current_primary_host() {
  docker exec "$PRIMARY" mongosh --quiet --eval '
    try { const h = db.hello(); print(h.primary || h.me || ""); } catch (e) { print(""); }
  ' 2>/dev/null | tail -n 1
}

ensure_replica_members() {
  local primary_host
  primary_host="$(get_current_primary_host)"
  [[ -z "$primary_host" ]] && fail "Could not discover current rs0 primary host."

  log "Ensuring rs0 contains $BACKUP_REPLICA_HOST and $ARBITER_REPLICA_HOST..."
  docker exec \
    -e BACKUP_REPLICA_HOST="$BACKUP_REPLICA_HOST" \
    -e ARBITER_REPLICA_HOST="$ARBITER_REPLICA_HOST" \
    "$PRIMARY" \
    mongosh --quiet --host "$primary_host" --eval '
      const backupHost = process.env.BACKUP_REPLICA_HOST;
      const arbiterHost = process.env.ARBITER_REPLICA_HOST;
      function memberNames() { return rs.status().members.map((m) => m.name); }
      let names = memberNames();

      if (!names.includes(backupHost)) {
        print("Adding missing backup member: " + backupHost);
        rs.add({ host: backupHost, priority: 1 });
        sleep(2000);
        names = memberNames();
      }
      if (!names.includes(arbiterHost)) {
        print("Setting default write concern before adding arbiter.");
        db.adminCommand({ setDefaultRWConcern: 1, defaultWriteConcern: { w: "majority" } });
        print("Adding missing arbiter member: " + arbiterHost);
        rs.addArb(arbiterHost);
        sleep(2000);
      }
    '
}

wait_for_replica_set() {
  log "Validating rs0 members and roles..."
  for _ in $(seq 1 30); do
    if docker exec "$PRIMARY" mongosh --quiet --eval '
      try {
        const s = rs.status();
        const hasPrimary = s.members.some((m) => m.stateStr === "PRIMARY");
        const hasBackup = s.members.some((m) => m.name.includes("mongo-backup") && (m.stateStr === "SECONDARY" || m.stateStr === "PRIMARY"));
        const hasArbiter = s.members.some((m) => m.name.includes("mongo-arbiter") && m.stateStr === "ARBITER");
        quit(hasPrimary && hasBackup && hasArbiter ? 0 : 1);
      } catch (e) { quit(1); }
    ' >/dev/null 2>&1; then
      return 0
    fi
    sleep 2
  done
  return 1
}

print_replica_state() {
  docker exec "$PRIMARY" mongosh --quiet --eval '
    const s = rs.status();
    print("Replica set: " + s.set);
    s.members.forEach((m) => print("  " + m.name + " -> " + m.stateStr));
  ' || true
}

main() {
  require_command docker
  [[ -f "$DATABASE_FILE" ]] || fail "Compose file not found: $DATABASE_FILE"

  if ! container_is_running "$PRIMARY"; then
    fail "$PRIMARY must be running first. Run: ./scripts/create_db_primary.sh"
  fi
  wait_for_healthy "$PRIMARY" || fail "$PRIMARY is not healthy."

  log "Starting $BACKUP and $ARBITER through Docker Compose..."
  compose up -d --no-deps "$BACKUP" "$ARBITER"
  wait_for_healthy "$BACKUP" || fail "$BACKUP did not become healthy."
  wait_for_running "$ARBITER" || fail "$ARBITER did not start."

  run_mongo_init || fail "$INIT failed to initialize/validate rs0."
  ensure_replica_members || fail "Failed to ensure rs0 contains backup and arbiter members."
  wait_for_replica_set || fail "Replica set rs0 did not reach the expected PRIMARY/SECONDARY/ARBITER state."

  log "Database backup/secondary is integrated in rs0."
  print_replica_state
}

main "$@"