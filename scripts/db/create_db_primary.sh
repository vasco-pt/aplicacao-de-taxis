#!/usr/bin/env bash
# Cria e inicia a instância da base de dados primária no GCP.
# Idempotente: se a VM já existir, arranca-a se estiver parada.
#
# Uso: ./scripts/db/create_db_primary.sh [N]
#   N  — número da VM de BD (default: 1 → ptir-db-1-w2)
#
# Exemplos:
#   ./scripts/db/create_db_primary.sh        # cria ptir-db-1-w2
#   ./scripts/db/create_db_primary.sh 3      # cria ptir-db-3-w2
set -euo pipefail

_N="${1:-1}"
[[ "$_N" =~ ^[1-9][0-9]*$ ]] || { printf 'ERRO: N deve ser um número inteiro positivo.\n' >&2; exit 1; }

PROJECT="o-teu-projeto-gcp"
ZONE="europe-west2-b"
DB_VM="ptir-db-${_N}-w2"
DB_TEMPLATE="ptir-db-template${PTIR_TEMPLATE_SUFFIX:--warm}"
case "$_N" in
  1) DB_PRIVATE_IP="10.154.0.24" ;;
  2) DB_PRIVATE_IP="10.154.0.29" ;;
  *)
    _db_base=$(( 23 + _N ))
    (( _db_base >= 29 )) && _db_base=$(( _db_base + 1 ))
    DB_PRIVATE_IP="10.154.0.${_db_base}"
    ;;
esac

log()  { printf '[%s] %s\n' "$(date '+%H:%M:%S')" "$*"; }
fail() { printf '[%s] ERRO: %s\n' "$(date '+%H:%M:%S')" "$*" >&2; exit 1; }

vm_exists() {
  gcloud compute instances describe "$DB_VM" \
    --project="$PROJECT" --zone="$ZONE" \
    --format='value(name)' 2>/dev/null | grep -q .
}

vm_status() {
  gcloud compute instances describe "$DB_VM" \
    --project="$PROJECT" --zone="$ZONE" \
    --format='value(status)' 2>/dev/null || echo "INEXISTENTE"
}

wait_for_vm_running() {
  local vm="$1" deadline=$(( SECONDS + 300 ))
  log "A aguardar que $vm fique RUNNING..."
  while (( SECONDS < deadline )); do
    local st
    st="$(gcloud compute instances describe "$vm" \
      --project="$PROJECT" --zone="$ZONE" \
      --format='value(status)' 2>/dev/null || true)"
    [[ "$st" == "RUNNING" ]] && { log "VM $vm a correr."; return 0; }
    printf '.'
    sleep 8
  done
  printf '\n'
  return 1
}

gcloud_ssh_cmd() {
  local cmd="$1"
  gcloud compute ssh "$DB_VM" \
    --project="$PROJECT" --zone="$ZONE" \
    --tunnel-through-iap \
    --quiet \
    --command="$cmd" 2>/dev/null
}

wait_for_mongo_primary() {
  local deadline=$(( SECONDS + 300 ))
  log "A aguardar que mongo-primary fique healthy..."
  while (( SECONDS < deadline )); do
    if gcloud_ssh_cmd "sudo docker inspect --format='{{.State.Health.Status}}' mongo-primary 2>/dev/null | grep -q healthy" 2>/dev/null; then
      return 0
    fi
    printf '.'
    sleep 10
  done
  printf '\n'
  return 1
}

main() {
  command -v gcloud >/dev/null 2>&1 || fail "gcloud não encontrado. Instala o Google Cloud SDK."

  log "=== Criar base de dados primária: $DB_VM ==="

  if vm_exists; then
    local status
    status="$(vm_status)"
    case "$status" in
      RUNNING)
        log "VM $DB_VM já está a correr. Nada a fazer."
        exit 0
        ;;
      TERMINATED|STOPPED)
        log "VM $DB_VM está parada. A arrancar..."
        gcloud compute instances start "$DB_VM" \
          --project="$PROJECT" --zone="$ZONE" --async --quiet
        wait_for_vm_running "$DB_VM" || fail "VM $DB_VM não ficou RUNNING."
        ;;
      *)
        fail "Estado inesperado da VM: $status"
        ;;
    esac
  else
    log "A criar VM $DB_VM a partir do template $DB_TEMPLATE..."
    gcloud compute instances create "$DB_VM" \
      --project="$PROJECT" \
      --zone="$ZONE" \
      --source-instance-template="$DB_TEMPLATE" \
      --private-network-ip="$DB_PRIVATE_IP" \
      --no-address \
      --async \
      --quiet
    wait_for_vm_running "$DB_VM" || fail "VM $DB_VM não ficou RUNNING."
  fi

  if wait_for_mongo_primary; then
    log "mongo-primary está healthy."
  else
    log "AVISO: Timeout a verificar mongo-primary. Verifica os logs:"
    log "  gcloud compute ssh $DB_VM --project=$PROJECT --zone=$ZONE --tunnel-through-iap -- 'docker logs mongo-primary --tail 30'"
    fail "mongo-primary nao ficou healthy; a parar o setup para nao criar uma topologia incompleta."
  fi

  log ""
  log "=== Base de dados primária pronta ==="
  log "  VM  : $DB_VM"
  log "  IP  : $DB_PRIVATE_IP:27017"
  log ""
  log "Próximo passo: ./scripts/db/create_db_backup.sh"
}

main "$@"
