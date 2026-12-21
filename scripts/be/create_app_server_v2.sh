#!/usr/bin/env bash
# Enunciado 3.1.1: create_app_server, versao v2 GCloud.
# Wrapper compatível com o fluxo final Bash/warm, sem dependência de PowerShell.
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"

APP_NAME="${1:-${APP_NAME:-ptir-app-3-w2}}"
PRIVATE_IP="${2:-${PRIVATE_IP:-}}"

# Por omissão, o v2 usa os templates pre-aquecidos. Pode ser desligado com:
#   PTIR_TEMPLATE_SUFFIX= ./scripts/be/create_app_server_v2.sh ...
export PTIR_TEMPLATE_SUFFIX="${PTIR_TEMPLATE_SUFFIX:--warm}"

exec "$SCRIPT_DIR/create_app_server.sh" "$APP_NAME" ${PRIVATE_IP:+"$PRIVATE_IP"}
