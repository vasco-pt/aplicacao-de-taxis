#!/usr/bin/env bash
set -euo pipefail

usage() {
  echo "Uso: $0 <comando> [--build] [-d] [--quiet] [args...]"
  echo "Comandos: up down start stop restart ps config exec logs build pull"
  exit 1
}

COMMAND=""
BUILD=false
DETACH=false
QUIET=false
EXTRA_ARGS=()

for arg in "$@"; do
  case "$arg" in
    up|down|start|stop|restart|ps|config|exec|logs|build|pull)
      COMMAND="$arg" ;;
    --build) BUILD=true ;;
    -d)      DETACH=true ;;
    --quiet) QUIET=true ;;
    *)       EXTRA_ARGS+=("$arg") ;;
  esac
done

if [[ -z "$COMMAND" ]]; then
  COMMAND="up"
fi

PROJECT_ROOT="$(cd "$(dirname "$0")/.." && pwd)"

COMPOSE_FILES=(
  "docker-compose.networks.yml"
  "docker-compose.database.yml"
  "docker-compose.backends.yml"
  "docker-compose.seed.yml"
  "docker-compose.load-balancers.yml"
)

for file in "${COMPOSE_FILES[@]}"; do
  path="$PROJECT_ROOT/$file"
  if [[ ! -f "$path" ]]; then
    echo "Ficheiro Compose nao encontrado: $path" >&2
    exit 1
  fi
done

DOCKER_ARGS=("compose")
for file in "${COMPOSE_FILES[@]}"; do
  DOCKER_ARGS+=("-f" "$PROJECT_ROOT/$file")
done

COMPOSE_ARGS=("$COMMAND")
if [[ "$COMMAND" == "up" && "$BUILD" == true ]]; then
  COMPOSE_ARGS+=("--build")
fi
if [[ "$COMMAND" == "up" && "$DETACH" == true ]]; then
  COMPOSE_ARGS+=("-d")
fi
if [[ "$COMMAND" == "config" && "$QUIET" == true ]]; then
  COMPOSE_ARGS+=("--quiet")
fi
COMPOSE_ARGS+=("${EXTRA_ARGS[@]+"${EXTRA_ARGS[@]}"}")

cd "$PROJECT_ROOT"
docker "${DOCKER_ARGS[@]}" "${COMPOSE_ARGS[@]}"
