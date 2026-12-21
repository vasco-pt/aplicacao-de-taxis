#!/usr/bin/env bash
# =====================================================================
# PTIR Taxi System — Inicialização de Base de Dados Vazia
# =====================================================================
# Este script garante uma base de dados completamente limpa e vazia,
# eliminando volumes antigos e reinstanciando o Replica Set rs0 de raiz.
#
# Deve ser guardado em: database/scripts/init_empty_db.sh
# =====================================================================

set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
COMPONENT_ROOT="$(cd "$SCRIPT_DIR/.." && pwd)"
DATABASE_FILE="$COMPONENT_ROOT/docker-compose.yml"

log() { printf '[%s] %s\n' "$(date '+%H:%M:%S')" "$*"; }
warn() { printf '[%s] Warning: %s\n' "$(date '+%H:%M:%S')" "$*" >&2; }
fail() { printf '[%s] Error: %s\n' "$(date '+%H:%M:%S')" "$*" >&2; exit 1; }

require_command() {
  command -v "$1" >/dev/null 2>&1 || fail "Comando necessário não encontrado: $1"
}

main() {
  require_command docker
  [[ -f "$DATABASE_FILE" ]] || fail "Ficheiro Docker Compose não encontrado em: $DATABASE_FILE"

  echo "====================================================================="
  echo "       INICIALIZAÇÃO DE BASE DE DADOS VAZIA (PTIR TAXI SYSTEM)       "
  echo "====================================================================="
  warn "AVISO CRÍTICO: Esta operação vai destruir permanentemente todos os"
  warn "dados existentes nos volumes locais (mongo_primary_data e mongo_backup_data)."
  echo "---------------------------------------------------------------------"

  # Confirmação interativa para evitar acidentes
  if [ -t 0 ]; then
    read -p "[?] Tens a certeza absoluta que queres limpar e iniciar a BD vazia? (s/N): " -r response
    if [[ ! "$response" =~ ^[Ss]$ ]]; then
      log "Operação cancelada pelo utilizador."
      exit 0
    fi
  fi

  log "1. A derrubar a infraestrutura atual e a remover volumes antigos..."
  # O argumento -v remove os volumes declarados no compose, garantindo uma limpeza total
  docker compose -f "$DATABASE_FILE" down -v

  log "2. A iniciar o nó principal de dados (mongo-primary)..."
  if [[ -x "$SCRIPT_DIR/create_db_primary.sh" ]]; then
    "$SCRIPT_DIR/create_db_primary.sh"
  else
    fail "Script create_db_primary.sh não encontrado ou sem permissões de execução."
  fi

  log "3. A integrar o nó secundário (backup) e o arbiter no Replica Set rs0..."
  if [[ -x "$SCRIPT_DIR/create_db_backup.sh" ]]; then
    "$SCRIPT_DIR/create_db_backup.sh"
  else
    fail "Script create_db_backup.sh não encontrado ou sem permissões de execução."
  fi

  echo "---------------------------------------------------------------------"
  log "✅ Base de dados limpa e inicializada com sucesso!"
  log "Estado atual do cluster:"
  docker exec mongo-primary mongosh --quiet --eval '
    const s = rs.status();
    print("  Replica Set: " + s.set + " (Totalmente Vazio)");
    s.members.forEach((m) => print("    - " + m.name + " -> " + m.stateStr));
  ' || true
  echo "====================================================================="
}

main "$@"