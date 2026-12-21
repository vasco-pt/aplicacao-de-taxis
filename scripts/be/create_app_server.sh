#!/usr/bin/env bash
# Cria uma nova instância de servidor aplicacional no GCP a partir do template.
# Sem argumento, escolhe automaticamente o próximo slot livre (começando em app-1).
#
# Uso: ./scripts/be/create_app_server.sh [N | ptir-app-N-w2]
#   N              — número da VM (ex: 3 → ptir-app-3-w2)
#   ptir-app-N-w2  — nome completo da VM (compatibilidade)
#   (sem args)     — próximo slot livre
#
# Exemplos:
#   ./scripts/be/create_app_server.sh      # próximo slot livre
#   ./scripts/be/create_app_server.sh 3    # cria ptir-app-3-w2
#   ./scripts/be/create_app_server.sh ptir-app-3-w2  # equivalente
set -euo pipefail

PROJECT="o-teu-projeto-gcp"
ZONE="europe-west2-b"
# PTIR_TEMPLATE_SUFFIX=-warm usa os templates pre-aquecidos (boot ~1 min).
# Vazio (default) usa os templates frios. Ver scripts/gcloud/build-warm-image.sh.
APP_TEMPLATE="ptir-app-template${PTIR_TEMPLATE_SUFFIX:--warm}"
LB1_VM="ptir-lb-1-w2"
LB2_VM="ptir-lb-2-w2"
DYNAMIC_POOL_PATH="/opt/ptir-taxi-system/lb/nginx/backend_pool.dynamic.conf"

# App-1 e app-2 têm IPs fixos reservados; a partir de app-3 são adicionados ao pool dinâmico.
declare -A FIXED_IPS=([1]="10.154.0.22" [2]="10.154.0.23")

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

ssh_cmd() {
  # Corre um comando remoto via IAP. Retorna o exit code do comando remoto.
  # Falha silenciosa se SSH não estiver ainda disponível.
  local vm="$1" cmd="$2"
  gcloud compute ssh "$vm" \
    --project="$PROJECT" --zone="$ZONE" \
    --tunnel-through-iap \
    --quiet \
    --command="$cmd" 2>/dev/null
}

slot_to_ip() {
  local slot="$1"
  [[ -n "${FIXED_IPS[$slot]+_}" ]] && echo "${FIXED_IPS[$slot]}" && return
  # Fórmula base: 10.154.0.(23+N). Salta .29 (reservado para ptir-db-2-w2).
  local base=$(( 23 + slot ))
  (( base >= 29 )) && base=$(( base + 1 ))
  echo "10.154.0.${base}"
}

find_next_slot() {
  local slot=1
  while vm_exists "ptir-app-${slot}-w2"; do
    slot=$(( slot + 1 ))
  done
  echo "$slot"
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

wait_for_ssh() {
  local vm="$1"
  local deadline=$(( SECONDS + 360 ))
  log "A aguardar SSH na VM $vm (pode demorar 1-2 min)..."
  while (( SECONDS < deadline )); do
    if ssh_cmd "$vm" "echo ok" 2>/dev/null | grep -q ok; then
      log "SSH disponível."
      return 0
    fi
    printf '.'
    sleep 10
  done
  printf '\n'
  warn "SSH não ficou disponível no tempo esperado. A VM pode ainda estar a inicializar."
  return 1
}

wait_for_backend() {
  local vm="$1"
  local deadline=$(( SECONDS + 300 ))
  log "A aguardar backend-1 ficar healthy em $vm..."
  while (( SECONDS < deadline )); do
    local status
    status="$(ssh_cmd "$vm" "sudo docker inspect --format='{{.State.Health.Status}}' backend-1 2>/dev/null || echo pending" 2>/dev/null || echo pending)"
    case "$status" in
      healthy)
        log "backend-1 healthy."
        return 0
        ;;
      unhealthy)
        warn "backend-1 ficou unhealthy. Ver logs na VM."
        return 1
        ;;
    esac
    printf '.'
    sleep 10
  done
  printf '\n'
  warn "Timeout. O backend pode precisar de mais tempo para arrancar."
  return 0
}

add_to_dynamic_pool() {
  local lbvm="$1" ip="$2"
  vm_exists "$lbvm" || return 0
  log "  A registar ${ip} no pool dinâmico de $lbvm..."
  ssh_cmd "$lbvm" "
    FILE='${DYNAMIC_POOL_PATH}'
    touch \"\$FILE\"
    for PORT in 5001 5002; do
      LINE=\"server ${ip}:\${PORT} max_fails=1 fail_timeout=5s;\"
      grep -qxF \"\$LINE\" \"\$FILE\" 2>/dev/null || echo \"\$LINE\" >> \"\$FILE\"
    done
    sudo docker exec lb-1 nginx -t 2>/dev/null && sudo docker exec lb-1 nginx -s reload 2>/dev/null
    echo 'nginx reloaded'
  " || warn "Não foi possível actualizar o pool em $lbvm (pode não estar activo ainda)."
}

main() {
  command -v gcloud >/dev/null 2>&1 || fail "gcloud não encontrado. Instala o Google Cloud SDK."

  local vm_name="${1:-}"
  if [[ -z "$vm_name" ]]; then
    local slot; slot="$(find_next_slot)"
    vm_name="ptir-app-${slot}-w2"
  elif [[ "$vm_name" =~ ^[1-9][0-9]*$ ]]; then
    vm_name="ptir-app-${vm_name}-w2"
  fi

  [[ "$vm_name" =~ ^ptir-app-([1-9][0-9]*)-w2$ ]] || \
    fail "Nome inválido: '$vm_name'. Formato: ptir-app-N-w2 ou apenas N (N >= 1)"

  local slot="${BASH_REMATCH[1]}"
  local vm_ip; vm_ip="$(slot_to_ip "$slot")"

  log "=== Criar servidor aplicacional: $vm_name (IP $vm_ip) ==="

  if vm_exists "$vm_name"; then
    local status
    status="$(vm_status "$vm_name")"
    case "$status" in
      RUNNING)
        log "VM $vm_name já existe e está a correr. Nada a fazer."
        exit 0
        ;;
      TERMINATED|STOPPED)
        log "VM $vm_name existe mas esta parada. A arrancar..."
        gcloud compute instances start "$vm_name" \
          --project="$PROJECT" --zone="$ZONE" --async --quiet
        wait_for_vm_running "$vm_name" || fail "VM $vm_name não ficou RUNNING."
        ;;
      *)
        fail "Estado inesperado da VM $vm_name: $status"
        ;;
    esac
  else
    gcloud compute instances create "$vm_name" \
      --project="$PROJECT" \
      --zone="$ZONE" \
      --source-instance-template="$APP_TEMPLATE" \
      --private-network-ip="$vm_ip" \
      --no-address \
      --async \
      --quiet
    wait_for_vm_running "$vm_name" || fail "VM $vm_name não ficou RUNNING."
  fi

  wait_for_ssh  "$vm_name" || true
  wait_for_backend "$vm_name" || true

  # App-3+ não estão no pool estático do nginx — registar dinamicamente.
  if (( slot >= 3 )); then
    add_to_dynamic_pool "$LB1_VM" "$vm_ip"
    add_to_dynamic_pool "$LB2_VM" "$vm_ip"
  fi

  # Seed automático apenas no primeiro backend (se BD ainda não populada)
  if (( slot == 1 )); then
    log ""
    log "Primeiro backend — a verificar se BD precisa de seed..."
    local _POPULATE_SCRIPT
    _POPULATE_SCRIPT="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)/../db/populate_db.sh"
    _PTIR_AUTO_POPULATE=1 bash "$_POPULATE_SCRIPT" || true
  fi

  log ""
  log "=== $vm_name criado ==="
  log "  IP   : $vm_ip"
  local pool_info; pool_info="$([ "$slot" -lt 3 ] && echo 'pool estático (pré-configurado no nginx)' || echo 'pool dinâmico (registado agora)')"
  log "  Nginx: $pool_info"
}

main "$@"
