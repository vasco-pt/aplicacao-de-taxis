#!/usr/bin/env bash
# Simula a falha total da VM de base de dados primária.
# Auto-detecta qual VM do replica set rs0 é actualmente PRIMARY e para-a.
#
# Uso: ./scripts/db/kill_db_primary.sh [N]
#   N — (opcional) número da VM a matar; se omitido, detecta automaticamente a PRIMARY
#       Com N: mata ptir-db-N-w2 mesmo que não seja PRIMARY (com aviso)
#       Sem N: só age se encontrar uma PRIMARY activa
#
# Exemplos:
#   ./scripts/db/kill_db_primary.sh      # detecta e mata a PRIMARY
#   ./scripts/db/kill_db_primary.sh 2    # mata ptir-db-2-w2 (seja qual for o seu estado)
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

show_rs_status() {
  local vms
  mapfile -t vms < <(running_db_vms)
  for vm in "${vms[@]:-}"; do
    [[ -n "$vm" ]] || continue
    local container
    container="$(active_mongo_container "$vm")"
    [[ -n "$container" ]] || continue
    local out
    out="$(ssh_cmd "$vm" \
      "sudo docker exec $container mongosh --quiet --eval \
       'try{const s=rs.status();print(\"Replica set: \"+s.set);s.members.forEach(m=>print(\"  \"+m.name+\" -> \"+m.stateStr));}catch(e){print(\"rs.status() indisponivel: \"+e.message);}' \
       2>/dev/null" 2>/dev/null || true)"
    if [[ -n "$out" ]]; then
      echo "$out"
      return 0
    fi
  done
  warn "Não foi possível obter estado do replica set."
}

find_target_vm() {
  # Todos os log/warn aqui vão para stderr: esta função é chamada com $() e só
  # deve escrever para stdout o nome da VM alvo.
  log "A analisar o replica set..." >&2
  local primary_vm=""
  local vms
  mapfile -t vms < <(running_db_vms)

  for vm in "${vms[@]:-}"; do
    [[ -n "$vm" ]] || continue
    local state
    state="$(vm_rs_state "$vm")"
    log "  $vm → $state" >&2
    if [[ "$state" == "PRIMARY" ]]; then
      primary_vm="$vm"
      break
    fi
  done

  if [[ -n "$_N_ARG" ]]; then
    local candidate="ptir-db-${_N_ARG}-w2"
    if [[ -z "$primary_vm" ]]; then
      warn "Não foi detectada nenhuma PRIMARY activa."
    elif [[ "$primary_vm" != "$candidate" ]]; then
      warn "A PRIMARY actual é $primary_vm, não $candidate."
      warn "A matar $candidate na mesma (pedido explícito)."
    fi
    echo "$candidate"
  else
    [[ -n "$primary_vm" ]] || fail "Não foi detectada nenhuma PRIMARY activa. Nada a matar."
    echo "$primary_vm"
  fi
}

wait_for_new_primary() {
  local killed_vm="$1"
  local deadline=$(( SECONDS + 60 ))
  log "A aguardar eleição de novo PRIMARY (~10-30s)..."
  while (( SECONDS < deadline )); do
    local vms
    mapfile -t vms < <(running_db_vms)
    for vm in "${vms[@]:-}"; do
      [[ -n "$vm" ]] || continue
      [[ "$vm" == "$killed_vm" ]] && continue
      [[ "$(vm_rs_state "$vm")" == "PRIMARY" ]] && {
        log "Novo PRIMARY eleito: $vm"
        return 0
      }
    done
    printf '.'
    sleep 5
  done
  printf '\n'
  warn "Timeout a aguardar novo PRIMARY. O MongoDB pode ainda estar em eleição."
  return 0
}

main() {
  command -v gcloud >/dev/null 2>&1 || fail "gcloud não encontrado. Instala o Google Cloud SDK."

  log "=== Simular falha total da VM de base de dados primária ==="
  log ""
  log "Estado ANTES:"
  show_rs_status

  local target_vm
  target_vm="$(find_target_vm)" || exit 1
  [[ -n "$target_vm" ]] || exit 1

  log ""
  log "  VM a matar: $target_vm"
  log ""

  log "A parar VM $target_vm (simulando falha)..."
  gcloud compute instances stop "$target_vm" \
    --project="$PROJECT" --zone="$ZONE" \
    --quiet
  log "VM $target_vm parada."

  wait_for_new_primary "$target_vm"

  log ""
  log "Estado DEPOIS:"
  show_rs_status

  log ""
  log "=== Falha simulada com sucesso ==="
  log "  $target_vm : PARADA"
  log "  Replica set rs0 deve ter eleito novo PRIMARY automaticamente."
  log ""
  log "Para confirmar promoção: ./scripts/db/promote_db_backup.sh"
  log "Para restaurar:          gcloud compute instances start $target_vm --project=$PROJECT --zone=$ZONE"
}

main "$@"
