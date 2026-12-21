#!/usr/bin/env bash
# Cria e inicia o load balancer principal com o IP estático público.
# Idempotente: se a VM já existir, arranca-a se estiver parada.
#
# Uso: ./scripts/nginx-lb-fe/create_lb.sh [N]
#   N — número do LB principal (default: 1 → ptir-lb-1-w2)
#
# Exemplos:
#   ./scripts/nginx-lb-fe/create_lb.sh      # cria ptir-lb-1-w2
#   ./scripts/nginx-lb-fe/create_lb.sh 3    # cria ptir-lb-3-w2
set -euo pipefail

_N="${1:-1}"
[[ "$_N" =~ ^[1-9][0-9]*$ ]] || { printf 'ERRO: N deve ser um número inteiro positivo.\n' >&2; exit 1; }

_lb_ip() {
  case "$1" in
    1) echo "10.154.0.21" ;;
    2) echo "10.154.0.25" ;;
    *) echo "10.154.0.$((50 + $1))" ;;
  esac
}

PROJECT="o-teu-projeto-gcp"
ZONE="europe-west2-b"
LB1_VM="ptir-lb-${_N}-w2"
LB_TEMPLATE="ptir-lb-template${PTIR_TEMPLATE_SUFFIX:--warm}"
LB1_PRIVATE_IP="$(_lb_ip "$_N")"
LB1_STATIC_EXT_IP="ptir-lb-${_N}-static-ip"
PUBLIC_URL="https://taxi.example.com/api/health"

log()  { printf '[%s] %s\n' "$(date '+%H:%M:%S')" "$*"; }
fail() { printf '[%s] ERRO: %s\n' "$(date '+%H:%M:%S')" "$*" >&2; exit 1; }
warn() { printf '[%s] AVISO: %s\n' "$(date '+%H:%M:%S')" "$*" >&2; }

vm_exists() {
  gcloud compute instances describe "$LB1_VM" \
    --project="$PROJECT" --zone="$ZONE" \
    --format='value(name)' 2>/dev/null | grep -q .
}

vm_status() {
  gcloud compute instances describe "$LB1_VM" \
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

wait_for_lb() {
  local deadline=$(( SECONDS + 300 ))
  log "A aguardar que o LB responda em $PUBLIC_URL..."
  while (( SECONDS < deadline )); do
    if curl -kfsS --max-time 5 "$PUBLIC_URL" 2>/dev/null | grep -q '"status"'; then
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

  log "=== Criar load balancer principal: $LB1_VM ==="

  if vm_exists; then
    local status
    status="$(vm_status)"
    case "$status" in
      RUNNING)
        log "VM $LB1_VM já está a correr. Nada a fazer."
        exit 0
        ;;
      TERMINATED|STOPPED)
        log "VM $LB1_VM está parada. A arrancar..."
        gcloud compute instances start "$LB1_VM" \
          --project="$PROJECT" --zone="$ZONE" --async --quiet
        wait_for_vm_running "$LB1_VM" || fail "VM $LB1_VM não ficou RUNNING."
        ;;
      *)
        fail "Estado inesperado da VM: $status"
        ;;
    esac
  else
    log "A criar VM $LB1_VM a partir do template $LB_TEMPLATE..."
    gcloud compute instances create "$LB1_VM" \
      --project="$PROJECT" \
      --zone="$ZONE" \
      --source-instance-template="$LB_TEMPLATE" \
      --private-network-ip="$LB1_PRIVATE_IP" \
      --address="$LB1_STATIC_EXT_IP" \
      --async \
      --quiet
    wait_for_vm_running "$LB1_VM" || fail "VM $LB1_VM não ficou RUNNING."
  fi

  if wait_for_lb; then
    log "Load balancer está a responder."
  else
    warn "Timeout a verificar o LB. Verifica os logs:"
    warn "  gcloud compute ssh $LB1_VM --project=$PROJECT --zone=$ZONE --tunnel-through-iap -- 'tail -30 /var/log/ptir-startup.log'"
  fi

  log ""
  log "=== Load balancer principal pronto ==="
  log "  VM       : $LB1_VM"
  log "  IP priv. : $LB1_PRIVATE_IP"
  log "  Frontend : https://taxi.example.com"
  log "  Health   : $PUBLIC_URL"
  log ""
  log "Próximo passo: ./scripts/nginx-lb-fe/create_lb_backup.sh"
}

main "$@"
