#!/usr/bin/env bash
# Termina uma instância de servidor aplicacional no GCP.
# Remove-a do pool dinâmico do nginx (se aplicável) e elimina a VM.
#
# Uso: ./scripts/be/kill_app_server.sh [N | ptir-app-N-w2]
#   N              — número da VM (ex: 3 → ptir-app-3-w2)
#   ptir-app-N-w2  — nome completo da VM (compatibilidade)
#   (sem args)     — mata o servidor com o número mais alto em execução
#
# Exemplos:
#   ./scripts/be/kill_app_server.sh      # mata o app-N mais alto a correr
#   ./scripts/be/kill_app_server.sh 3    # mata ptir-app-3-w2
#   ./scripts/be/kill_app_server.sh ptir-app-3-w2  # equivalente
set -euo pipefail

PROJECT="o-teu-projeto-gcp"
ZONE="europe-west2-b"

LB1_VM="ptir-lb-1-w2"
LB2_VM="ptir-lb-2-w2"

DYNAMIC_POOL_PATH="/opt/ptir-taxi-system/lb/nginx/backend_pool.dynamic.conf"

declare -A FIXED_IPS=(
  [1]="10.154.0.22"
  [2]="10.154.0.23"
)

log()  { printf '[%s] %s\n' "$(date '+%H:%M:%S')" "$*"; }
fail() { printf '[%s] ERRO: %s\n' "$(date '+%H:%M:%S')" "$*" >&2; exit 1; }
warn() { printf '[%s] AVISO: %s\n' "$(date '+%H:%M:%S')" "$*" >&2; }

vm_exists() {
  gcloud compute instances describe "$1" \
    --project="$PROJECT" --zone="$ZONE" \
    --format='value(name)' 2>/dev/null | grep -q .
}

gcloud_ssh_cmd() {
  local vm="$1"
  local cmd="$2"
  gcloud compute ssh "$vm" \
    --project="$PROJECT" --zone="$ZONE" \
    --tunnel-through-iap \
    --quiet \
    --command="$cmd" 2>/dev/null
}

slot_to_ip() {
  local slot="$1"
  if [[ -n "${FIXED_IPS[$slot]+_}" ]]; then
    echo "${FIXED_IPS[$slot]}"
    return
  fi
  # Fórmula base: 10.154.0.(23+N). Salta .29 (reservado para ptir-db-2-w2).
  local base=$(( 23 + slot ))
  (( base >= 29 )) && base=$(( base + 1 ))
  echo "10.154.0.${base}"
}

remove_from_dynamic_pool() {
  local lbvm="$1"
  local ip="$2"
  vm_exists "$lbvm" || return 0
  log "  A remover ${ip} do pool dinâmico em $lbvm..."
  gcloud_ssh_cmd "$lbvm" "
    FILE='${DYNAMIC_POOL_PATH}'
    [[ -f \"\$FILE\" ]] || exit 0
    for PORT in 5001 5002; do
      sed -i \"/server ${ip}:\${PORT} /d\" \"\$FILE\" 2>/dev/null || true
    done
    sudo docker exec lb-1 nginx -t 2>/dev/null && sudo docker exec lb-1 nginx -s reload 2>/dev/null && echo 'nginx reloaded'
  " || warn "Não foi possível actualizar o pool em $lbvm."
}

find_highest_running() {
  gcloud compute instances list \
    --project="$PROJECT" --zones="$ZONE" \
    --filter="name~^ptir-app-[0-9]+-w2$ AND status=RUNNING" \
    --format="value(name)" 2>/dev/null \
    | sort -t'-' -k3 -n | tail -1
}

main() {
  command -v gcloud >/dev/null 2>&1 || fail "gcloud não encontrado."

  local vm_name="${1:-}"

  if [[ -z "$vm_name" ]]; then
    vm_name="$(find_highest_running)"
    [[ -n "$vm_name" ]] || fail "Nenhum servidor aplicacional em execução encontrado."
    log "Sem argumento → a matar o servidor com número mais alto: $vm_name"
  elif [[ "$vm_name" =~ ^[1-9][0-9]*$ ]]; then
    vm_name="ptir-app-${vm_name}-w2"
  fi

  [[ "$vm_name" =~ ^ptir-app-([1-9][0-9]*)-w2$ ]] || \
    fail "Nome inválido: '$vm_name'. Formato esperado: ptir-app-N-w2 ou apenas N (N >= 1)"

  local slot="${BASH_REMATCH[1]}"
  local vm_ip
  vm_ip="$(slot_to_ip "$slot")"

  vm_exists "$vm_name" || fail "A VM $vm_name não existe."

  log "=== Terminar servidor aplicacional: $vm_name (${vm_ip}) ==="

  # Servidores adicionais (app-3+) têm entrada no pool dinâmico — remover.
  # App-1 e app-2 estão no pool estático; o nginx marca-os como down automaticamente.
  if (( slot >= 3 )); then
    remove_from_dynamic_pool "$LB1_VM" "$vm_ip"
    remove_from_dynamic_pool "$LB2_VM" "$vm_ip"
  else
    log "  App-${slot} está no pool estático — nginx vai detectar a falha automaticamente."
  fi

  log "A eliminar VM $vm_name..."
  gcloud compute instances delete "$vm_name" \
    --project="$PROJECT" --zone="$ZONE" --quiet

  log ""
  log "=== Servidor $vm_name eliminado ==="
  log "  IP: $vm_ip (removido do pool se era adicional)"
}

main "$@"
