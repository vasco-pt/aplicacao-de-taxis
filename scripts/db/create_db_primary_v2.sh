#!/usr/bin/env bash
# Enunciado 3.1.2: create_db_primary, versao v2 GCloud.
# Wrapper compatível com o fluxo final Bash/warm.
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
export PTIR_TEMPLATE_SUFFIX="${PTIR_TEMPLATE_SUFFIX:--warm}"

exec "$SCRIPT_DIR/create_db_primary.sh"
