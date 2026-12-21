#!/usr/bin/env bash
# Setup alternativo v2 para a avaliacao de redes.
#
# Mantem a mesma topologia do setup principal, mas chama os wrappers *_v2.sh.
# Por defeito, os wrappers v2 usam templates warm. Para forcar templates frios:
#   PTIR_TEMPLATE_SUFFIX= ./scripts/chave-mestra/setup_v2.sh
#
# Uso recomendado para ensaio limpo:
#   ./scripts/chave-mestra/setup_v2.sh --clean
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
log() { printf '\n\033[1;36m[CHAVE-MESTRA V2] %s\033[0m\n' "$*"; }

log "=== SETUP V2 COMPLETO DO PROJETO PTIR ==="

if [[ "${1:-}" == "--clean" ]]; then
  log "[0/7] Limpeza previa pedida (--clean)"
  bash "$ROOT/scripts/chave-mestra/destroy.sh" --yes
fi

log "[1/7] Bastion administrativo"
bash "$ROOT/bastion/scripts/create_bastion.sh"

log "[2/7] Base de dados - PRIMARY"
bash "$ROOT/scripts/db/create_db_primary_v2.sh"

log "[3/7] Base de dados - BACKUP + ARBITER"
bash "$ROOT/scripts/db/create_db_backup_v2.sh"

log "[4/7] Servidor aplicacional - app-1"
bash "$ROOT/scripts/be/create_app_server_v2.sh" ptir-app-1-w2 10.154.0.22

log "[5/7] Servidor aplicacional - app-2"
bash "$ROOT/scripts/be/create_app_server_v2.sh" ptir-app-2-w2 10.154.0.23

log "[6/7] Load balancer - principal"
bash "$ROOT/scripts/nginx-lb-fe/create_lb_v2.sh"

log "[7/7] Load balancer - backup"
bash "$ROOT/scripts/nginx-lb-fe/create_lb_backup_v2.sh"

printf '\n\033[1;32m============================================\033[0m\n'
printf '\033[1;32m  Sistema online em https://taxi.example.com\033[0m\n'
printf '\033[1;32m  Login admin: NIF 999999999 / admin123\033[0m\n'
printf '\033[1;32m============================================\033[0m\n\n'
