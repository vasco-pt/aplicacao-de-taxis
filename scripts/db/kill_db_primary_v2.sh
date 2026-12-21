#!/usr/bin/env bash
# Enunciado 3.1.2: kill_db_primary, versao v2 GCloud.
# Wrapper compatível com o fluxo final Bash.
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"

exec "$SCRIPT_DIR/kill_db_primary.sh"
