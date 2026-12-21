#!/usr/bin/env bash
# Enunciado 3.1.3: kill_lb_primary, versao v2 GCloud.
# Wrapper compatível com o fluxo final Bash.
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"

exec "$SCRIPT_DIR/kill_lb_primary.sh"
