#!/usr/bin/env bash
# Cria um nó de BD com o papel correto detectado automaticamente.
#
# Lógica:
#   - Se não existir PRIMARY no cluster → cria ptir-db-N-w2 como PRIMARY
#   - Se já existir PRIMARY             → cria ptir-db-N-w2 como SECONDARY
#
# Uso: ./scripts/db/create_db.sh [N]
#   N — número da VM a criar (opcional)
#       Se omitido, escolhe o menor número de VM que não esteja a correr
#
# Exemplos:
#   ./scripts/db/create_db.sh       # cria o próximo nó livre com o papel adequado
#   ./scripts/db/create_db.sh 3     # cria ptir-db-3-w2 como PRIMARY ou SECONDARY
set -euo pipefail

_N_ARG="${1:-}"
if [[ -n "$_N_ARG" ]]; then
  [[ "$_N_ARG" =~ ^[0-9]+$ ]] || { printf 'ERRO: N deve ser um número inteiro positivo.\n' >&2; exit 1; }
fi

PROJECT="o-teu-projeto-gcp"
ZONE="europe-west2-b"
ROOT="$(cd "$(dirname "$0")/../.." && pwd)"

log()  { printf '[%s] %s\n' "$(date '+%H:%M:%S')" "$*"; }
fail() { printf '[%s] ERRO: %s\n' "$(date '+%H:%M:%S')" "$*" >&2; exit 1; }
warn() { printf '[%s] AVISO: %s\n' "$(date '+%H:%M:%S')" "$*" >&2; }

ssh_cmd() {
  local vm="$1" cmd="$2"
  gcloud compute ssh "$vm" \
    --project="$PROJECT" --zone="$ZONE" \
    --tunnel-through-iap \
    --quiet \
    --command="$cmd" 2>/dev/null
}

active_mongo_container() {
  local vm="$1"
  ssh_cmd "$vm" \
    "sudo docker ps --format '{{.Names}}' 2>/dev/null | grep -E '^mongo-(primary|backup)$' | head -1" \
    2>/dev/null | tr -d '\r' || true
}

vm_rs_state() {
  local vm="$1"
  local container
  container="$(active_mongo_container "$vm")"
  [[ -n "$container" ]] || { echo "NONE"; return; }
  ssh_cmd "$vm" \
    "sudo docker exec $container mongosh --quiet --eval \
     'try{const h=db.hello();print(h.isWritablePrimary?\"PRIMARY\":h.secondary?\"SECONDARY\":\"OTHER\");}catch(e){print(\"NONE\");}' \
     2>/dev/null" 2>/dev/null \
    | tr -d '\r' | grep -E '^(PRIMARY|SECONDARY|OTHER|NONE)$' | tail -1 || echo "NONE"
}

running_db_vms() {
  gcloud compute instances list \
    --project="$PROJECT" --zones="$ZONE" \
    --filter="name~^ptir-db-[0-9]+-w2$ AND status=RUNNING" \
    --format="value(name)" 2>/dev/null | sort -t'-' -k3 -n
}

vm_exists() {
  gcloud compute instances describe "$1" \
    --project="$PROJECT" --zone="$ZONE" \
    --format='value(name)' 2>/dev/null | grep -q .
}

# Devolve o menor N de VM que não está em execução (começa em 1)
next_free_n() {
  local n=1
  while gcloud compute instances list \
      --project="$PROJECT" --zones="$ZONE" \
      --filter="name=ptir-db-${n}-w2 AND status=RUNNING" \
      --format="value(name)" 2>/dev/null | grep -q .; do
    (( n++ ))
  done
  echo "$n"
}

# Encontra a VM que é PRIMARY e devolve o seu N
find_primary_n() {
  local vms
  mapfile -t vms < <(running_db_vms)
  for vm in "${vms[@]:-}"; do
    if [[ "$(vm_rs_state "$vm")" == "PRIMARY" ]]; then
      # extrai N de ptir-db-N-w2
      local n="${vm#ptir-db-}"
      echo "${n%-w2}"
      return 0
    fi
  done
  return 1
}

main() {
  command -v gcloud >/dev/null 2>&1 || fail "gcloud não encontrado. Instala o Google Cloud SDK."

  log "=== Criar nó de base de dados ==="
  log "A analisar o estado do cluster..."

  local primary_n=""
  primary_n="$(find_primary_n 2>/dev/null || true)"

  # Determinar N da nova VM
  local target_n
  if [[ -n "$_N_ARG" ]]; then
    target_n="$_N_ARG"
  else
    target_n="$(next_free_n)"
    log "  N não especificado → próximo livre: $target_n"
  fi

  local target_vm="ptir-db-${target_n}-w2"

  # Verificar se a VM já existe e está a correr
  if gcloud compute instances list \
      --project="$PROJECT" --zones="$ZONE" \
      --filter="name=${target_vm} AND status=RUNNING" \
      --format="value(name)" 2>/dev/null | grep -q .; then
    local current_state
    current_state="$(vm_rs_state "$target_vm")"
    log "  $target_vm já está a correr ($current_state). Nada a criar."
    exit 0
  fi

  if [[ -z "$primary_n" ]]; then
    log "  Nenhuma PRIMARY detectada → a criar $target_vm como PRIMARY"
    log ""
    "$ROOT/scripts/db/create_db_primary.sh" "$target_n"
    log ""
    local app_vm
    app_vm="$(gcloud compute instances list \
      --project="$PROJECT" --zones="$ZONE" \
      --filter="name~^ptir-app-[0-9]+-w2$ AND status=RUNNING" \
      --format="value(name)" 2>/dev/null | head -1)"
    if [[ -z "$app_vm" ]]; then
      printf '\n'
      printf '  ╔══════════════════════════════════════════════════════════════╗\n'
      printf '  ║  CUIDADO: base de dados NÃO populada                        ║\n'
      printf '  ║  Não existe nenhum servidor aplicacional (BE) a correr.     ║\n'
      printf '  ║  Cria um app server e corre depois:                         ║\n'
      printf '  ║    ./scripts/be/create_app_server.sh                        ║\n'
      printf '  ║    ./scripts/db/populate_db.sh                              ║\n'
      printf '  ╚══════════════════════════════════════════════════════════════╝\n'
      printf '\n'
    else
      log "=== Primeira PRIMARY criada — a popular a base de dados ==="
      "$ROOT/scripts/db/populate_db.sh" || {
        printf '\n'
        printf '  ╔══════════════════════════════════════════════════════════════╗\n'
        printf '  ║  CUIDADO: base de dados NÃO populada                        ║\n'
        printf '  ║  populate_db.sh falhou. Corre manualmente:                  ║\n'
        printf '  ║    ./scripts/db/populate_db.sh                              ║\n'
        printf '  ╚══════════════════════════════════════════════════════════════╝\n'
        printf '\n'
      }
    fi
  else
    local primary_vm="ptir-db-${primary_n}-w2"
    log "  PRIMARY detectada: $primary_vm → a criar $target_vm como SECONDARY"
    if [[ "$target_n" == "$primary_n" ]]; then
      fail "$target_vm já é PRIMARY. Escolhe um número diferente para o SECONDARY."
    fi
    log ""
    exec "$ROOT/scripts/db/create_db_backup.sh" "$primary_n" "$target_n"
  fi
}

main "$@"
