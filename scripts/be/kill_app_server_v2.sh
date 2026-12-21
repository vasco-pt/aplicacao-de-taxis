#!/usr/bin/env bash
# Enunciado 3.1.1: kill_app_server, versao v2 GCloud.
# Wrapper compatível com o fluxo final Bash.
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
APP_NAME="${1:-${APP_NAME:-ptir-app-2-w2}}"
PRIVATE_IP="${2:-${PRIVATE_IP:-}}"

exec "$SCRIPT_DIR/kill_app_server.sh" "$APP_NAME" ${PRIVATE_IP:+"$PRIVATE_IP"}
