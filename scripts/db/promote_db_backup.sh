#!/usr/bin/env bash
# Promove um nó SECONDARY do replica set rs0 a PRIMARY.
#
# Uso: ./scripts/db/promote_db_backup.sh [N]
#   N — número da VM a promover (opcional)
#       Se omitido, ou se ptir-db-N-w2 não existir / não for SECONDARY:
#         → detecta automaticamente o SECONDARY com menor número entre as VMs em execução
#
# Exemplos:
#   ./scripts/db/promote_db_backup.sh        # promove o SECONDARY com menor N
#   ./scripts/db/promote_db_backup.sh 3      # promove ptir-db-3-w2 (se for SECONDARY)
#   ./scripts/db/promote_db_backup.sh 5      # ptir-db-5-w2 não existe → fallback para menor N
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

vm_running() {
  gcloud compute instances describe "$1" \
    --project="$PROJECT" --zone="$ZONE" \
    --format='value(status)' 2>/dev/null | grep -q RUNNING
}

ssh_cmd() {
  local vm="$1" cmd="$2"
  gcloud compute ssh "$vm" \
    --project="$PROJECT" --zone="$ZONE" \
    --tunnel-through-iap \
    --quiet \
    --command="$cmd" 2>/dev/null
}

# Devolve o nome do container mongo ativo na VM (mongo-primary ou mongo-backup)
active_mongo_container() {
  local vm="$1"
  ssh_cmd "$vm" \
    "sudo docker ps --format '{{.Names}}' 2>/dev/null | grep -E '^mongo-(primary|backup)$' | head -1" \
    2>/dev/null | tr -d '\r' || true
}

# Devolve o estado RS da VM: PRIMARY, SECONDARY, OTHER ou NONE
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

# Lista todas as VMs ptir-db-N-w2 em execução, ordenadas por N crescente
running_db_vms() {
  gcloud compute instances list \
    --project="$PROJECT" --zones="$ZONE" \
    --filter="name~^ptir-db-[0-9]+-w2$ AND status=RUNNING" \
    --format="value(name)" 2>/dev/null | sort -t'-' -k3 -n
}

# Mostra o estado do replica set a partir de qualquer VM disponível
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

# Determina qual VM promover e qual é o PRIMARY atual
# Output: "TARGET_VM PRIMARY_VM" (PRIMARY_VM pode ser vazio)
resolve_vms() {
  # Todos os log/warn aqui vão para stderr: esta função é chamada com $() e só
  # deve escrever para stdout o resultado final "TARGET_VM PRIMARY_VM".
  log "A analisar o replica set..." >&2
  local primary_vm="" first_secondary=""
  local vms
  mapfile -t vms < <(running_db_vms)

  for vm in "${vms[@]:-}"; do
    [[ -n "$vm" ]] || continue
    local state
    state="$(vm_rs_state "$vm")"
    log "  $vm → $state" >&2
    case "$state" in
      PRIMARY)   [[ -z "$primary_vm"      ]] && primary_vm="$vm" ;;
      SECONDARY) [[ -z "$first_secondary" ]] && first_secondary="$vm" ;;
    esac
  done

  local target_vm=""

  if [[ -n "$_N_ARG" ]]; then
    # Com N explícito: forçar promoção dessa VM mesmo que já exista PRIMARY
    local candidate="ptir-db-${_N_ARG}-w2"
    local cstate
    cstate="$(vm_rs_state "$candidate" 2>/dev/null || echo "NONE")"
    if [[ "$cstate" == "PRIMARY" ]]; then
      log "  $candidate já é PRIMARY. Nada a promover." >&2
      exit 0
    elif [[ "$cstate" == "SECONDARY" ]]; then
      target_vm="$candidate"
      log "  → Alvo: $target_vm (número pedido: ${_N_ARG})" >&2
    else
      warn "ptir-db-${_N_ARG}-w2 não é SECONDARY (estado: $cstate). A procurar SECONDARY com menor número..."
      target_vm="$first_secondary"
    fi
  else
    # Sem N: só intervém se não houver PRIMARY funcional
    if [[ -n "$primary_vm" ]]; then
      log "  PRIMARY já existe: $primary_vm. Nada a fazer." >&2
      log "  Para forçar promoção de outra VM: $0 <N>" >&2
      exit 0
    fi
    target_vm="$first_secondary"
  fi

  [[ -n "$target_vm" ]] || fail "Nenhum SECONDARY encontrado no replica set. Verifica se as VMs de BD estão a correr."

  echo "$target_vm ${primary_vm:-}"
}

force_promotion() {
  local primary_vm="$1" target_vm="$2"
  local primary_container target_container
  primary_container="$(active_mongo_container "$primary_vm")"
  target_container="$(active_mongo_container "$target_vm")"

  if [[ -n "$primary_container" ]]; then
    log "A forçar stepDown em $primary_vm ($primary_container)..."
    ssh_cmd "$primary_vm" \
      "sudo docker exec $primary_container mongosh --quiet --eval \
       'try{db.adminCommand({replSetStepDown:60,force:true});print(\"stepDown ok\");}catch(e){print(\"stepDown: \"+e.message);}' \
       2>/dev/null || true" 2>/dev/null || warn "Não foi possível contactar $primary_vm."
    sleep 5
  fi

  log "A pedir stepUp em $target_vm ($target_container)..."
  ssh_cmd "$target_vm" \
    "sudo docker exec $target_container mongosh --quiet --eval \
     'try{rs.stepUp();print(\"stepUp ok\");}catch(e){print(\"stepUp: \"+e.message);}' \
     2>/dev/null || true" || warn "Erro durante stepUp."
}

wait_for_target_primary() {
  local target_vm="$1"
  local deadline=$(( SECONDS + 45 ))
  log "A aguardar que $target_vm se torne PRIMARY..."
  while (( SECONDS < deadline )); do
    [[ "$(vm_rs_state "$target_vm")" == "PRIMARY" ]] && { log "$target_vm é PRIMARY."; return 0; }
    printf '.'
    sleep 5
  done
  printf '\n'
  warn "Timeout a aguardar PRIMARY."
  return 1
}

main() {
  command -v gcloud >/dev/null 2>&1 || fail "gcloud não encontrado. Instala o Google Cloud SDK."

  log "=== Promover nó de reserva a PRIMARY ==="
  log ""
  log "Estado ANTES:"
  show_rs_status

  local target_vm primary_vm _resolve_out
  _resolve_out="$(resolve_vms)" || exit 1
  [[ -n "$_resolve_out" ]] || exit 0   # resolve_vms saiu 0 sem output = "nada a fazer"
  read -r target_vm primary_vm <<< "$_resolve_out"
  [[ -n "$target_vm" ]] || exit 1

  log ""
  log "  Alvo a promover : $target_vm"
  log "  Primário atual  : ${primary_vm:-(não detectado)}"
  log ""

  if [[ "$(vm_rs_state "$target_vm")" == "PRIMARY" ]]; then
    log "$target_vm já é PRIMARY. Nada a fazer."
  else
    if [[ -n "$primary_vm" ]] && vm_running "$primary_vm" 2>/dev/null; then
      log "Primário acessível → promoção manual (stepDown + stepUp)."
      force_promotion "$primary_vm" "$target_vm"
    else
      log "Primário não acessível → a aguardar auto-eleição do MongoDB..."
    fi
    wait_for_target_primary "$target_vm" || warn "Promoção pode ainda estar em curso."
  fi

  log ""
  log "Estado DEPOIS:"
  show_rs_status

  if [[ "$(vm_rs_state "$target_vm")" == "PRIMARY" ]]; then
    log ""
    log "=== Promoção concluída com sucesso ==="
    log "  $target_vm : PRIMARY"
  else
    warn "$target_vm ainda não é PRIMARY. Pode precisar de mais tempo."
    warn "Verifica: gcloud compute ssh $target_vm --project=$PROJECT --zone=$ZONE --tunnel-through-iap -- 'docker exec mongo-backup mongosh --eval rs.status()'"
  fi
}

main "$@"
