#!/usr/bin/env bash
# Cria toda a infraestrutura PTIR no GCP:
# Bastion -> DB primaria -> DB backup -> App 1 -> App 2 -> LB1 -> LB2.
#
# Uso (templates frios, boot ~4-5 min/VM):
#   ./scripts/chave-mestra/setup.sh
#
# Uso (templates warm pre-aquecidos, boot ~1 min/VM — recomendado para a demo):
#   PTIR_TEMPLATE_SUFFIX=-warm ./scripts/chave-mestra/setup.sh
#   PTIR_TEMPLATE_SUFFIX=-warm ./scripts/chave-mestra/setup.sh --clean
# A variavel e herdada pelos scripts create_* chamados abaixo. Os templates warm
# sao criados por scripts/gcloud/build-warm-image.sh.
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
log() { printf '\n\033[1;36m[CHAVE-MESTRA] %s\033[0m\n' "$*"; }

log "=== SETUP COMPLETO DO PROJETO PTIR ==="

if [[ "${1:-}" == "--clean" ]]; then
  log "[0/7] Limpeza previa pedida (--clean)"
  bash "$ROOT/scripts/chave-mestra/destroy.sh" --yes
fi

log "[1/7] Bastion administrativo"
bash "$ROOT/bastion/scripts/create_bastion.sh"

log "[2/7] Base de dados - PRIMARY"
bash "$ROOT/scripts/db/create_db_primary.sh"

log "[3/7] Base de dados - BACKUP + ARBITER"
bash "$ROOT/scripts/db/create_db_backup.sh"

log "[4/7] Servidor aplicacional - app-1"
bash "$ROOT/scripts/be/create_app_server.sh" ptir-app-1-w2

log "[5/7] Servidor aplicacional - app-2"
bash "$ROOT/scripts/be/create_app_server.sh" ptir-app-2-w2

log "[6/7] Load balancer - principal"
bash "$ROOT/scripts/nginx-lb-fe/create_lb.sh"

log "[7/7] Load balancer - backup"
bash "$ROOT/scripts/nginx-lb-fe/create_lb_backup.sh"

printf '\n\033[1;32m============================================\033[0m\n'
printf '\033[1;32m  Sistema online em https://taxi.example.com\033[0m\n'
printf '\033[1;32m  Login admin: NIF 999999999 / admin123\033[0m\n'
printf '\033[1;32m============================================\033[0m\n\n'
