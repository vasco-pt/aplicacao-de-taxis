#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
COMPONENT_ROOT="$(cd "$SCRIPT_DIR/.." && pwd)"
COMPOSE_FILE="$COMPONENT_ROOT/docker-compose.yml"
CERT_SCRIPT="$SCRIPT_DIR/generate-local-tls-cert.sh"
FULLCHAIN="$COMPONENT_ROOT/nginx/certs/fullchain.pem"
PRIVKEY="$COMPONENT_ROOT/nginx/certs/privkey.pem"

BUILD_FLAG=""
DETACH_FLAG="-d"

for arg in "$@"; do
  case "$arg" in
    --build)
      BUILD_FLAG="--build"
      ;;
    --no-detach)
      DETACH_FLAG=""
      ;;
  esac
done

if [[ ! -f "$FULLCHAIN" || ! -f "$PRIVKEY" ]]; then
  "$CERT_SCRIPT"
fi

cd "$COMPONENT_ROOT"
docker compose -f "$COMPOSE_FILE" up $BUILD_FLAG $DETACH_FLAG
