#!/usr/bin/env bash
# Teste basico para validar a sintaxe do novo Compose e estrutura.
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
COMPONENT_ROOT="$(cd "$SCRIPT_DIR/.." && pwd)"

echo "A validar a configuracao do Docker Compose na pasta /database..."
docker compose -f "$COMPONENT_ROOT/docker-compose.yml" config >/dev/null

echo "A validar permissoes de execucao nos scripts..."
for script in "$COMPONENT_ROOT/scripts/"*.sh; do
    if [ ! -x "$script" ]; then
        echo "Aviso: O script $script nao tem permissoes de execucao."
        chmod +x "$script"
        echo "Permissoes corrigidas para $script."
    fi
done

echo "Validacao estrutural concluida com sucesso."