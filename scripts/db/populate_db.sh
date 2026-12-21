#!/usr/bin/env bash
# Popula a base de dados com dados de teste (seed).
# Deteta automaticamente qual app VM está disponível e quais DB VMs estão ativas.
#
# Uso: ./scripts/db/populate_db.sh
#   (sem args)   — interativo: confirma antes de sobrescrever dados existentes;
#                  se não houver PRIMARY oferece promover um SECONDARY
#
# Chamado internamente por create_app_server.sh com _PTIR_AUTO_POPULATE=1:
#   - garante PRIMARY (aguarda ou promove automaticamente)
#   - só faz seed se a BD não tiver dados
set -euo pipefail

PROJECT="o-teu-projeto-gcp"
ZONE="europe-west2-b"
_AUTO="${_PTIR_AUTO_POPULATE:-0}"
_DB_SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"

log()  { printf '[%s] %s\n' "$(date '+%H:%M:%S')" "$*"; }
fail() { printf '[%s] ERRO: %s\n' "$(date '+%H:%M:%S')" "$*" >&2; exit 1; }
warn() { printf '[%s] AVISO: %s\n' "$(date '+%H:%M:%S')" "$*" >&2; }

gcloud_ssh() {
  local vm="$1" cmd="$2"
  gcloud compute ssh "$vm" \
    --project="$PROJECT" --zone="$ZONE" \
    --tunnel-through-iap --quiet \
    --command="$cmd" </dev/null 2>/dev/null
}

find_running_app_vm() {
  local vm
  for vm in ptir-app-1-w2 ptir-app-2-w2; do
    local status
    status="$(gcloud compute instances describe "$vm" \
      --project="$PROJECT" --zone="$ZONE" \
      --format='value(status)' 2>/dev/null || true)"
    [[ "$status" == "RUNNING" ]] && { echo "$vm"; return 0; }
  done
  local dynamic
  dynamic="$(gcloud compute instances list \
    --project="$PROJECT" --zones="$ZONE" \
    --filter="name~^ptir-app AND status=RUNNING" \
    --format='value(name)' 2>/dev/null | head -1 || true)"
  [[ -n "$dynamic" ]] && { echo "$dynamic"; return 0; }
  return 1
}

build_mongodb_uri() {
  local hosts="" vm ip status
  for vm in ptir-db-1-w2 ptir-db-2-w2; do
    status="$(gcloud compute instances describe "$vm" \
      --project="$PROJECT" --zone="$ZONE" \
      --format='value(status)' 2>/dev/null || true)"
    if [[ "$status" == "RUNNING" ]]; then
      ip="$(gcloud compute instances describe "$vm" \
        --project="$PROJECT" --zone="$ZONE" \
        --format='value(networkInterfaces[0].networkIP)' 2>/dev/null)"
      [[ "$vm" == "ptir-db-1-w2" ]] && hosts="${hosts:+$hosts,}${ip}:27017" \
                                     || hosts="${hosts:+$hosts,}${ip}:27018"
    fi
  done
  [[ -n "$hosts" ]] || return 1
  printf 'mongodb://%s/taxi_system?replicaSet=rs0&readPreference=primaryPreferred&serverSelectionTimeoutMS=5000\n' "$hosts"
}

_active_mongo_container() {
  local vm="$1"
  gcloud_ssh "$vm" \
    "sudo docker ps --format '{{.Names}}' 2>/dev/null | grep -E '^mongo-(primary|backup)\$' | head -1" \
    | tr -d '\r' || true
}

# Verifica se a BD taxi_system já tem dados, consultando o nó PRIMARY.
# Devolve 0 (tem dados) ou 1 (vazia / sem PRIMARY acessível).
db_has_data() {
  local vm container is_primary result
  for vm in ptir-db-1-w2 ptir-db-2-w2; do
    local status
    status="$(gcloud compute instances describe "$vm" \
      --project="$PROJECT" --zone="$ZONE" \
      --format='value(status)' 2>/dev/null || true)"
    [[ "$status" == "RUNNING" ]] || continue
    container="$(_active_mongo_container "$vm")"
    [[ -n "$container" ]] || continue
    is_primary="$(gcloud_ssh "$vm" \
      "sudo docker exec $container mongosh --quiet --eval \
       'try{print(db.hello().isWritablePrimary?\"yes\":\"no\");}catch(e){print(\"no\");}' \
       2>/dev/null" | tr -d '\r' | grep -E '^(yes|no)$' | tail -1 || true)"
    [[ "$is_primary" == "yes" ]] || continue
    result="$(gcloud_ssh "$vm" \
      "sudo docker exec $container mongosh --quiet taxi_system --eval \
       'try{print(db.getCollectionNames().filter(c=>!c.startsWith(\"system.\")).length>0?\"yes\":\"no\");}catch(e){print(\"no\");}' \
       2>/dev/null" | tr -d '\r' | grep -E '^(yes|no)$' | tail -1 || true)"
    [[ "$result" == "yes" ]] && return 0
    return 1  # PRIMARY encontrado, BD vazia
  done
  return 1  # sem PRIMARY acessível → tratar como vazia
}

# Limpa a BD taxi_system no nó PRIMARY (drop database)
wipe_db() {
  local vm container is_primary
  log "A limpar dados existentes da BD (drop taxi_system)..."
  for vm in ptir-db-1-w2 ptir-db-2-w2; do
    local status
    status="$(gcloud compute instances describe "$vm" \
      --project="$PROJECT" --zone="$ZONE" \
      --format='value(status)' 2>/dev/null || true)"
    [[ "$status" == "RUNNING" ]] || continue
    container="$(_active_mongo_container "$vm")"
    [[ -n "$container" ]] || continue
    is_primary="$(gcloud_ssh "$vm" \
      "sudo docker exec $container mongosh --quiet --eval \
       'try{print(db.hello().isWritablePrimary?\"yes\":\"no\");}catch(e){print(\"no\");}' \
       2>/dev/null" | tr -d '\r' | grep -E '^(yes|no)$' | tail -1 || true)"
    if [[ "$is_primary" == "yes" ]]; then
      gcloud_ssh "$vm" \
        "sudo docker exec $container mongosh --quiet taxi_system --eval \
         'db.dropDatabase();print(\"BD limpa.\");' 2>/dev/null" || true
      log "BD limpa."
      return 0
    fi
  done
  fail "Nenhum PRIMARY disponível para limpar a BD."
}

# Verifica rapidamente se há PRIMARY (sem loop de espera)
find_primary_vm() {
  local vm container is_primary
  for vm in ptir-db-1-w2 ptir-db-2-w2; do
    local status
    status="$(gcloud compute instances describe "$vm" \
      --project="$PROJECT" --zone="$ZONE" \
      --format='value(status)' 2>/dev/null || true)"
    [[ "$status" == "RUNNING" ]] || continue
    container="$(_active_mongo_container "$vm")"
    [[ -n "$container" ]] || continue
    is_primary="$(gcloud_ssh "$vm" \
      "sudo docker exec $container mongosh --quiet --eval \
       'try{print(db.hello().isWritablePrimary?\"yes\":\"no\");}catch(e){print(\"no\");}' \
       2>/dev/null" | tr -d '\r' | grep -E '^(yes|no)$' | tail -1 || true)"
    [[ "$is_primary" == "yes" ]] && { echo "$vm"; return 0; }
  done
  return 1
}

# Aguarda PRIMARY com loop (timeout em segundos)
wait_for_db_primary() {
  local timeout="${1:-120}"
  local deadline=$(( SECONDS + timeout ))
  log "A aguardar PRIMARY da BD (max ${timeout}s)..."
  local vm container is_primary
  while (( SECONDS < deadline )); do
    for vm in ptir-db-1-w2 ptir-db-2-w2; do
      local status
      status="$(gcloud compute instances describe "$vm" \
        --project="$PROJECT" --zone="$ZONE" \
        --format='value(status)' 2>/dev/null || true)"
      [[ "$status" == "RUNNING" ]] || continue
      container="$(_active_mongo_container "$vm")"
      [[ -n "$container" ]] || continue
      is_primary="$(gcloud_ssh "$vm" \
        "sudo docker exec $container mongosh --quiet --eval \
         'try{print(db.hello().isWritablePrimary?\"yes\":\"no\");}catch(e){print(\"no\");}' \
         2>/dev/null" | tr -d '\r' | grep -E '^(yes|no)$' | tail -1 || true)"
      [[ "$is_primary" == "yes" ]] && { log "PRIMARY disponível: $vm."; return 0; }
    done
    (( SECONDS < deadline )) || break
    printf '.'
    sleep 8
  done
  printf '\n'
  return 1
}

# Chama promote_db_backup.sh para eleger um SECONDARY a PRIMARY
promote_primary() {
  log "A chamar promote_db_backup.sh para eleger PRIMARY..."
  bash "${_DB_SCRIPT_DIR}/promote_db_backup.sh" || true
}

wait_for_backend() {
  local app_vm="$1"
  local timeout="${2:-300}"
  local deadline=$(( SECONDS + timeout ))
  log "A aguardar backend-1 em $app_vm (servidor up + MongoDB conectado)..."
  while (( SECONDS < deadline )); do
    local db_status
    db_status="$(gcloud_ssh "$app_vm" \
      "sudo docker exec backend-1 node -e \
        'const h=require(\"http\");h.get(\"http://127.0.0.1:5000/api/health\",r=>{let d=\"\";r.on(\"data\",c=>d+=c);r.on(\"end\",()=>{try{process.stdout.write(JSON.parse(d).database||\"disconnected\");}catch(e){process.stdout.write(\"error\");}});r.on(\"error\",()=>process.stdout.write(\"error\"));});' \
        2>/dev/null || echo error" || echo error)"
    if [[ "$db_status" == "connected" ]]; then
      log "backend-1 healthy e MongoDB conectado."
      return 0
    fi
    (( SECONDS < deadline )) || break
    printf '.'
    sleep 10
  done
  printf '\n'
  return 1
}

run_seed() {
  local app_vm="$1"
  log "A executar seed..."
  gcloud compute ssh "$app_vm" \
    --project="$PROJECT" --zone="$ZONE" \
    --tunnel-through-iap \
    --quiet \
    --command="sudo docker exec backend-1 npm run seed"
  log ""
  log "=== Seed concluído ==="
  log "  Admin  : NIF 999999999 / admin123"
  log "  Sistema: https://taxi.example.com"
}

main() {
  command -v gcloud >/dev/null 2>&1 || fail "gcloud não encontrado."

  if [[ "$_AUTO" == "1" ]]; then
    log "=== Seed automático (1.º backend criado) ==="
  else
    log "=== Popular base de dados com dados de teste ==="
  fi

  log "A detetar app VM disponível..."
  local app_vm
  if ! app_vm="$(find_running_app_vm)"; then
    if [[ "$_AUTO" == "1" ]]; then
      warn "Sem app VM disponível — seed adiado. Corre manualmente: ./scripts/db/populate_db.sh"
      exit 0
    fi
    fail "Nenhuma app VM (ptir-app-*) está a correr. Executa primeiro: ./scripts/be/create_app_server.sh"
  fi
  log "App VM: $app_vm"

  if [[ "$_AUTO" == "1" ]]; then
    # ── Modo automático (chamado por create_app_server.sh) ────────────────

    # Verificar se há DB VMs
    if ! build_mongodb_uri >/dev/null 2>&1; then
      warn "Nenhuma DB VM disponível — seed adiado."
      warn "Quando a BD estiver pronta, corre: ./scripts/db/populate_db.sh"
      exit 0
    fi

    # Garantir PRIMARY (aguarda; se expirar, tenta promover; aguarda de novo)
    log "A verificar PRIMARY da BD..."
    if ! wait_for_db_primary 60; then
      log "Sem PRIMARY após 1 min — a tentar promoção automática..."
      promote_primary
      if ! wait_for_db_primary 60; then
        warn "PRIMARY não disponível após promoção — seed adiado."
        warn "Corre: ./scripts/db/populate_db.sh"
        exit 0
      fi
    fi

    # Agora que temos PRIMARY, verificar se BD já foi populada
    log "A verificar se a BD já tem dados..."
    if db_has_data; then
      log "BD já populada — seed automático ignorado."
      exit 0
    fi
    log "BD ainda sem dados."

    # Aguardar backend + MongoDB connectivity
    if ! wait_for_backend "$app_vm" 120; then
      log "Backend não conectou — a tentar re-promover PRIMARY..."
      promote_primary
      if ! wait_for_backend "$app_vm" 120; then
        warn "Backend não ficou pronto com MongoDB — seed adiado."
        warn "Quando o sistema estiver pronto, corre: ./scripts/db/populate_db.sh"
        exit 0
      fi
    fi

  else
    # ── Modo interativo (chamado directamente pelo utilizador) ────────────

    log "A verificar que pelo menos uma DB VM está ativa..."
    build_mongodb_uri >/dev/null || \
      fail "Nenhuma DB VM (ptir-db-*) está a correr. Executa primeiro: ./scripts/db/create_db_primary.sh"

    # Verificar PRIMARY; se não existir, oferecer promoção
    log "A verificar PRIMARY da BD..."
    if ! find_primary_vm >/dev/null 2>&1; then
      printf '\n'
      warn "Nenhum PRIMARY encontrado no replica set."
      printf '[%s] Queres promover um SECONDARY a PRIMARY? (yes/N): ' "$(date '+%H:%M:%S')"
      local confirm_prim; read -r confirm_prim
      if [[ "$confirm_prim" == "yes" ]]; then
        promote_primary
        wait_for_db_primary 90 || \
          fail "PRIMARY não ficou disponível após promoção."
      else
        fail "Não é possível popular sem PRIMARY no replica set."
      fi
    fi

    # Verificar dados existentes (agora que temos PRIMARY)
    if db_has_data; then
      printf '\n'
      warn "A BD já tem dados."
      printf '[%s] Queres limpar e repopular? Esta operação é irreversível. (yes/N): ' "$(date '+%H:%M:%S')"
      local confirm_wipe; read -r confirm_wipe
      if [[ "$confirm_wipe" != "yes" ]]; then
        log "Cancelado."
        exit 0
      fi
      wipe_db
    fi

    # Aguardar backend + MongoDB; se expirar, oferecer promover e tentar de novo
    if ! wait_for_backend "$app_vm" 300; then
      printf '\n'
      warn "Backend não conectou ao MongoDB em 5 min."
      printf '[%s] Queres tentar promover PRIMARY e aguardar de novo? (yes/N): ' "$(date '+%H:%M:%S')"
      local confirm_retry; read -r confirm_retry
      if [[ "$confirm_retry" == "yes" ]]; then
        promote_primary
        wait_for_backend "$app_vm" 180 || \
          fail "Backend ainda não conectou ao MongoDB após nova tentativa."
      else
        fail "Backend não conectou ao MongoDB. Verifica o estado do sistema."
      fi
    fi

  fi

  run_seed "$app_vm"
}

main "$@"
