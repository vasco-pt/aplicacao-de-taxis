#!/usr/bin/env bash
# Enunciado 3.1.2: promote_db_backup, versao v2 GCloud.
# Wrapper compatível com o fluxo final Bash.
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"

exec "$SCRIPT_DIR/promote_db_backup.sh"
