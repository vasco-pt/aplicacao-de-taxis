#!/usr/bin/env bash
# Para o nginx no load balancer activo, simulando uma falha de serviço.
# Auto-detecta qual VM tem o IP público estático (= o LB activo).
# A VM continua a correr — apenas o container nginx é parado.
#
# Uso: ./scripts/nginx-lb-fe/kill_lb_primary.sh [N]
#   N — (opcional) número do LB a matar; se omitido, detecta automaticamente o activo
#       Com N: mata nginx em ptir-lb-N-w2 mesmo que não tenha IP público (com aviso)
#       Sem N: só age se encontrar um LB com IP público
#
# Exemplos:
#   ./scripts/nginx-lb-fe/kill_lb_primary.sh      # detecta e mata o LB activo
#   ./scripts/nginx-lb-fe/kill_lb_primary.sh 2    # mata nginx em ptir-lb-2-w2
set -euo pipefail

_N_ARG="${1:-}"
if [[ -n "$_N_ARG" ]]; then
  [[ "$_N_ARG" =~ ^[1-9][0-9]*$ ]] || { printf 'ERRO: N deve ser um número inteiro positivo.\n' >&2; exit 1; }
fi

PROJECT="o-teu-projeto-gcp"
ZONE="europe-west2-b"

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

running_lb_vms() {
  gcloud compute instances list \
    --project="$PROJECT" --zones="$ZONE" \
    --filter="name~^ptir-lb-[0-9]+-w2$ AND status=RUNNING" \
    --format="value(name)" 2>/dev/null | sort -t'-' -k3 -n
}

vm_has_external_ip() {
  local vm="$1"
  gcloud compute instances describe "$vm" \
    --project="$PROJECT" --zone="$ZONE" \
    --format='value(networkInterfaces[0].accessConfigs[0].natIP)' 2>/dev/null | grep -q .
}

nginx_running() {
  local vm="$1"
  ssh_cmd "$vm" \
    "sudo docker inspect --format='{{.State.Running}}' lb-1 2>/dev/null || echo false" \
    2>/dev/null | tr -d '\r' | grep -q "^true$"
}

find_target_vm() {
  # Todos os log/warn aqui vão para stderr: esta função é chamada com $() e só
  # deve escrever para stdout o nome da VM alvo.
  log "A analisar os load balancers em execução..." >&2
  local active_vm=""
  local vms
  mapfile -t vms < <(running_lb_vms)

  for vm in "${vms[@]:-}"; do
    [[ -n "$vm" ]] || continue
    if vm_has_external_ip "$vm"; then
      log "  $vm → ACTIVO (tem IP público)" >&2
      active_vm="$vm"
    else
      log "  $vm → standby (sem IP público)" >&2
    fi
  done

  if [[ -n "$_N_ARG" ]]; then
    local candidate="ptir-lb-${_N_ARG}-w2"
    if [[ -z "$active_vm" ]]; then
      warn "Nenhum LB activo detectado." >&2
    elif [[ "$active_vm" != "$candidate" ]]; then
      warn "O LB activo é $active_vm, não $candidate." >&2
      warn "A matar nginx em $candidate na mesma (pedido explícito)." >&2
    fi
    echo "$candidate"
  else
    [[ -n "$active_vm" ]] || fail "Nenhum LB com IP público encontrado. Nada a matar."
    echo "$active_vm"
  fi
}

main() {
  command -v gcloud >/dev/null 2>&1 || fail "gcloud não encontrado. Instala o Google Cloud SDK."

  log "=== Simular falha do load balancer activo ==="
  log ""

  local target_vm
  target_vm="$(find_target_vm)" || exit 1
  [[ -n "$target_vm" ]] || exit 1

  gcloud compute instances describe "$target_vm" \
    --project="$PROJECT" --zone="$ZONE" \
    --format='value(name)' 2>/dev/null | grep -q . \
    || fail "VM $target_vm não existe."

  log ""
  log "  VM a matar: $target_vm"
  log "  A VM continua a correr — apenas o nginx é parado."
  log ""

  log "Estado ANTES:"
  ssh_cmd "$target_vm" \
    "sudo docker ps --filter 'name=lb' --format 'table {{.Names}}\t{{.Status}}'" 2>/dev/null || true

  log ""
  if ! nginx_running "$target_vm"; then
    warn "Container lb-1 já não está a correr em $target_vm."
    exit 0
  fi

  log "A parar nginx em $target_vm..."
  ssh_cmd "$target_vm" "sudo docker stop lb-1" || fail "Erro ao parar o container nginx."

  log ""
  log "Estado DEPOIS:"
  ssh_cmd "$target_vm" \
    "sudo docker ps -a --filter 'name=lb' --format 'table {{.Names}}\t{{.Status}}'" 2>/dev/null || true

  log ""
  log "=== Falha simulada ==="
  log "  $target_vm : nginx PARADO (VM continua viva)"
  log "  taxi.example.com: INACESSÍVEL até LB de reserva ser promovido"
  log ""
  log "Para promover: ./scripts/nginx-lb-fe/promote_lb_backup.sh"
  log "Para restaurar: gcloud compute ssh $target_vm --project=$PROJECT --zone=$ZONE --tunnel-through-iap -- 'docker start lb-1'"
}

main "$@"
