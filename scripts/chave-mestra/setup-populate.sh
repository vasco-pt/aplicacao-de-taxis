#!/usr/bin/env bash
# Cria toda a infraestrutura e popula a base de dados com dados de demo.
#
# Uso: ./scripts/chave-mestra/setup-populate.sh
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
log() { printf '\n\033[1;36m[CHAVE-MESTRA] %s\033[0m\n' "$*"; }

log "=== SETUP + POPULATE DO PROJETO PTIR ==="

log "[1/6] Base de dados — PRIMARY"
bash "$ROOT/scripts/db/create_db_primary.sh"

log "[2/6] Base de dados — BACKUP + ARBITER"
bash "$ROOT/scripts/db/create_db_backup.sh"

log "[3/6] Servidor aplicacional — app-1"
bash "$ROOT/scripts/be/create_app_server.sh" ptir-app-1-w2

log "[4/6] Servidor aplicacional — app-2"
bash "$ROOT/scripts/be/create_app_server.sh" ptir-app-2-w2

log "[5/6] Load balancer — principal"
bash "$ROOT/scripts/nginx-lb-fe/create_lb.sh"

log "[6/6] Load balancer — backup"
bash "$ROOT/scripts/nginx-lb-fe/create_lb_backup.sh"

log "[+] Popular base de dados com dados de demo"
_PTIR_AUTO_POPULATE=1 bash "$ROOT/scripts/db/populate_db.sh"

printf '\n\033[1;32m============================================\033[0m\n'
printf '\033[1;32m  Sistema online em https://taxi.example.com\033[0m\n'
printf '\033[1;32m  Admin puro    : NIF 999999999 / admin123\033[0m\n'
printf '\033[1;32m  Todos os roles: NIF 200000003 / luisa123\033[0m\n'
printf '\033[1;32m============================================\033[0m\n\n'
