#!/usr/bin/env bash
# Cria e inicia o load balancer de reserva em modo standby (sem IP público).
# Idempotente: se a VM já existir, arranca-a se estiver parada.
#
# Uso: ./scripts/nginx-lb-fe/create_lb_backup.sh [N]
#   N — número do LB de reserva (opcional)
#       Se omitido, escolhe o menor número de VM que não esteja a correr
#
# Exemplos:
#   ./scripts/nginx-lb-fe/create_lb_backup.sh      # próximo slot livre
#   ./scripts/nginx-lb-fe/create_lb_backup.sh 3    # cria ptir-lb-3-w2
set -euo pipefail

_N_ARG="${1:-}"
if [[ -n "$_N_ARG" ]]; then
  [[ "$_N_ARG" =~ ^[1-9][0-9]*$ ]] || { printf 'ERRO: N deve ser um número inteiro positivo.\n' >&2; exit 1; }
fi

_lb_ip() {
  case "$1" in
    1) echo "10.154.0.21" ;;
    2) echo "10.154.0.25" ;;
    *) echo "10.154.0.$((50 + $1))" ;;
  esac
}

PROJECT="o-teu-projeto-gcp"
ZONE="europe-west2-b"
LB_TEMPLATE="ptir-lb-template${PTIR_TEMPLATE_SUFFIX:--warm}"

log()  { printf '[%s] %s\n' "$(date '+%H:%M:%S')" "$*"; }
fail() { printf '[%s] ERRO: %s\n' "$(date '+%H:%M:%S')" "$*" >&2; exit 1; }
warn() { printf '[%s] AVISO: %s\n' "$(date '+%H:%M:%S')" "$*" >&2; }

vm_exists() {
  gcloud compute instances describe "$1" \
    --project="$PROJECT" --zone="$ZONE" \
    --format='value(name)' 2>/dev/null | grep -q .
}

vm_status() {
  gcloud compute instances describe "$1" \
    --project="$PROJECT" --zone="$ZONE" \
    --format='value(status)' 2>/dev/null || echo "INEXISTENTE"
}

vm_has_external_ip() {
  gcloud compute instances describe "$1" \
    --project="$PROJECT" --zone="$ZONE" \
    --format='value(networkInterfaces[0].accessConfigs[0].natIP)' 2>/dev/null | grep -q .
}

# Devolve o menor N≥2 de LB que não está a correr (lb-1 é sempre o slot do LB activo)
next_free_lb_n() {
  local n=2
  while gcloud compute instances list \
      --project="$PROJECT" --zones="$ZONE" \
      --filter="name=ptir-lb-${n}-w2 AND status=RUNNING" \
      --format="value(name)" 2>/dev/null | grep -q .; do
    (( n++ ))
  done
  echo "$n"
}

resolve_n() {
  # Todos os log/warn aqui vão para stderr: esta função é chamada com $() e só
  # deve escrever para stdout o número N final.
  local n
  if [[ -n "$_N_ARG" ]]; then
    n="$_N_ARG"
    local vm="ptir-lb-${n}-w2"
    # Conflito: já está a correr
    if gcloud compute instances list \
        --project="$PROJECT" --zones="$ZONE" \
        --filter="name=${vm} AND status=RUNNING" \
        --format="value(name)" 2>/dev/null | grep -q .; then
      if vm_has_external_ip "$vm"; then
        fail "$vm já está a correr como LB ACTIVO (tem IP público). Escolhe outro número."
      else
        log "$vm já está a correr como standby. Nada a criar." >&2
        exit 0
      fi
    fi
  else
    n="$(next_free_lb_n)"
    log "N não especificado → próximo livre: $n" >&2
  fi
  echo "$n"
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

wait_for_nginx() {
  local vm="$1"
  local deadline=$(( SECONDS + 240 ))
  log "A aguardar que o nginx em $vm esteja a correr..."
  while (( SECONDS < deadline )); do
    local state
    state="$(gcloud compute ssh "$vm" \
      --project="$PROJECT" --zone="$ZONE" \
      --tunnel-through-iap \
      --quiet \
      --command="sudo docker inspect --format='{{.State.Running}}' lb-1 2>/dev/null || echo false" 2>/dev/null || echo "false")"
    if [[ "$state" == "true" ]]; then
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

  local _N
  _N="$(resolve_n)" || exit 1
  [[ -n "$_N" ]] || exit 0
  local LB2_VM="ptir-lb-${_N}-w2"
  local LB2_PRIVATE_IP; LB2_PRIVATE_IP="$(_lb_ip "$_N")"

  log "=== Criar load balancer de reserva: $LB2_VM ==="

  if vm_exists "$LB2_VM"; then
    local status
    status="$(vm_status "$LB2_VM")"
    case "$status" in
      TERMINATED|STOPPED)
        log "VM $LB2_VM está parada. A arrancar..."
        gcloud compute instances start "$LB2_VM" \
          --project="$PROJECT" --zone="$ZONE" --async --quiet
        wait_for_vm_running "$LB2_VM" || fail "VM $LB2_VM não ficou RUNNING."
        ;;
      *)
        fail "Estado inesperado da VM: $status"
        ;;
    esac
  else
    log "A criar VM $LB2_VM a partir do template $LB_TEMPLATE (sem IP público)..."
    gcloud compute instances create "$LB2_VM" \
      --project="$PROJECT" \
      --zone="$ZONE" \
      --source-instance-template="$LB_TEMPLATE" \
      --private-network-ip="$LB2_PRIVATE_IP" \
      --no-address \
      --async \
      --quiet
    wait_for_vm_running "$LB2_VM" || fail "VM $LB2_VM não ficou RUNNING."
  fi

  if wait_for_nginx "$LB2_VM"; then
    log "nginx em $LB2_VM está a correr (modo standby)."
  else
    warn "Timeout a verificar nginx em $LB2_VM. Verifica os logs:"
    warn "  gcloud compute ssh $LB2_VM --project=$PROJECT --zone=$ZONE --tunnel-through-iap -- 'tail -30 /var/log/ptir-startup.log'"
  fi

  log ""
  log "=== Load balancer de reserva pronto (standby) ==="
  log "  VM       : $LB2_VM"
  log "  IP priv. : $LB2_PRIVATE_IP (sem IP público)"
  log "  Modo     : STANDBY — aguarda promoção"
  log ""
  log "Para simular falha do LB activo : ./scripts/nginx-lb-fe/kill_lb_primary.sh"
  log "Para promover este LB           : ./scripts/nginx-lb-fe/promote_lb_backup.sh <N_ACTIVO> ${_N}"
}

main "$@"
