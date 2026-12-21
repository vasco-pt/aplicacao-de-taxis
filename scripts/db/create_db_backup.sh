#!/usr/bin/env bash
# Cria a VM de base de dados de reserva e distribui o replica set rs0.
#
# Uso: ./scripts/db/create_db_backup.sh [N_PRIMARY] [N_BACKUP]
#   N_PRIMARY — número da VM primária  (default: 1 → ptir-db-1-w2)
#   N_BACKUP  — número da VM de reserva (default: 2 → ptir-db-2-w2)
#
# Exemplos:
#   ./scripts/db/create_db_backup.sh        # db-1 (primary) + db-2 (backup)
#   ./scripts/db/create_db_backup.sh 1 3    # db-1 (primary) + db-3 (backup)
set -euo pipefail

_N1="${1:-1}"
_N2="${2:-2}"
[[ "$_N1" =~ ^[1-9][0-9]*$ && "$_N2" =~ ^[1-9][0-9]*$ ]] || { printf 'ERRO: N deve ser um número inteiro positivo.\n' >&2; exit 1; }
[[ "$_N1" != "$_N2" ]] || { printf 'ERRO: N_PRIMARY e N_BACKUP têm de ser diferentes.\n' >&2; exit 1; }

_db_ip() {
  case "$1" in
    1) echo "10.154.0.24" ;;
    2) echo "10.154.0.29" ;;
    *)
      local _base=$(( 23 + $1 ))
      (( _base >= 29 )) && _base=$(( _base + 1 ))
      echo "10.154.0.${_base}"
      ;;
  esac
}

PROJECT="o-teu-projeto-gcp"
ZONE="europe-west2-b"
DB1_VM="ptir-db-${_N1}-w2"
DB2_VM="ptir-db-${_N2}-w2"
DB_TEMPLATE="ptir-db-template${PTIR_TEMPLATE_SUFFIX:--warm}"
DB1_IP="$(_db_ip "$_N1")"
DB2_IP="$(_db_ip "$_N2")"
APP_DIR="/opt/ptir-taxi-system"
COMPOSE_PROJECT="ptir"
ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
STARTUP_SCRIPT="$ROOT/scripts/setup/gcloud-startup.sh"

# Endereços do replica set: db-2 usa portos 27018/27019 (igual a db-1, mas noutra VM)
DB1_PRIMARY_ADDR="${DB1_IP}:27017"
DB2_BACKUP_ADDR="${DB2_IP}:27018"
DB2_ARBITER_ADDR="${DB2_IP}:27019"

log()  { printf '[%s] %s\n' "$(date '+%H:%M:%S')" "$*"; }
fail() { printf '[%s] ERRO: %s\n' "$(date '+%H:%M:%S')" "$*" >&2; exit 1; }
warn() { printf '[%s] AVISO: %s\n' "$(date '+%H:%M:%S')" "$*" >&2; }

vm_exists() {
  gcloud compute instances describe "$1" \
    --project="$PROJECT" --zone="$ZONE" \
    --format='value(name)' 2>/dev/null | grep -q .
}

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

read_template_metadata() {
  local key="$1" value
  value="$(gcloud compute instance-templates describe "$DB_TEMPLATE" \
    --project="$PROJECT" \
    --flatten="properties.metadata.items[]" \
    --format="value[separator='@@@'](properties.metadata.items.key,properties.metadata.items.value)" \
    | awk -F'@@@' -v k="$key" '$1==k {print substr($0, length($1)+4); exit}')"
  printf '%s' "$value"
}

read_instance_metadata() {
  local vm="$1" key="$2" value
  value="$(gcloud compute instances describe "$vm" \
    --project="$PROJECT" \
    --zone="$ZONE" \
    --flatten="metadata.items[]" \
    --format="value[separator='@@@'](metadata.items.key,metadata.items.value)" \
    | awk -F'@@@' -v k="$key" '$1==k {print substr($0, length($1)+4); exit}')"
  printf '%s' "$value"
}

db2_metadata_complete() {
  [[ "$(read_instance_metadata "$DB2_VM" ptir-role)" == "db" ]] &&
  [[ -n "$(read_instance_metadata "$DB2_VM" ptir-artifact-bucket)" ]] &&
  [[ -n "$(read_instance_metadata "$DB2_VM" ptir-artifact-object)" ]]
}

db2_metadata() {
  local bucket object compose jwt_secret salt_rounds token_expiration
  bucket="$(read_template_metadata ptir-artifact-bucket)"
  object="$(read_template_metadata ptir-artifact-object)"
  compose="$(read_template_metadata ptir-compose-project)"
  jwt_secret="$(read_template_metadata ptir-jwt-secret)"
  salt_rounds="$(read_template_metadata ptir-salt-rounds)"
  token_expiration="$(read_template_metadata ptir-token-expiration)"

  [[ -n "$bucket" ]] || fail "Metadata ptir-artifact-bucket em falta no template $DB_TEMPLATE."
  [[ -n "$object" ]] || fail "Metadata ptir-artifact-object em falta no template $DB_TEMPLATE."

  printf 'ptir-role=db,ptir-artifact-bucket=%s,ptir-artifact-object=%s,ptir-compose-project=%s,ptir-mongo-bind-ip=%s,ptir-mongo-replica-host=%s,ptir-jwt-secret=%s,ptir-salt-rounds=%s,ptir-token-expiration=%s' \
    "$bucket" \
    "$object" \
    "${compose:-ptir}" \
    "$DB2_IP" \
    "$DB2_IP" \
    "${jwt_secret:-ptir-taxi-2025-secret}" \
    "${salt_rounds:-10}" \
    "${token_expiration:-24h}"
}

apply_db2_metadata() {
  [[ -f "$STARTUP_SCRIPT" ]] || fail "Startup script nao encontrado: $STARTUP_SCRIPT"
  gcloud compute instances add-metadata "$DB2_VM" \
    --project="$PROJECT" \
    --zone="$ZONE" \
    --metadata="$(db2_metadata)" \
    --metadata-from-file=startup-script="$STARTUP_SCRIPT" \
    --quiet >/dev/null
}

create_db2_vm() {
  [[ -f "$STARTUP_SCRIPT" ]] || fail "Startup script nao encontrado: $STARTUP_SCRIPT"
  gcloud compute instances create "$DB2_VM" \
    --project="$PROJECT" \
    --zone="$ZONE" \
    --source-instance-template="$DB_TEMPLATE" \
    --private-network-ip="$DB2_IP" \
    --metadata="$(db2_metadata)" \
    --metadata-from-file=startup-script="$STARTUP_SCRIPT" \
    --no-address \
    --async \
    --quiet
  wait_for_vm_running "$DB2_VM" || fail "VM $DB2_VM não ficou RUNNING."
}

db2_bootstrap_ready() {
  ssh_cmd "$DB2_VM" "test -d '$APP_DIR' && command -v docker >/dev/null 2>&1" >/dev/null 2>&1
}

wait_for_db2_bootstrap() {
  local deadline=$(( SECONDS + 360 ))
  log "A aguardar bootstrap PTIR em $DB2_VM..."
  while (( SECONDS < deadline )); do
    if db2_bootstrap_ready; then
      log "Bootstrap PTIR detectado."
      return 0
    fi
    printf '.'
    sleep 10
  done
  printf '\n'
  warn "Bootstrap PTIR nao ficou pronto em $DB2_VM no tempo esperado."
  return 1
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
  log "A aguardar SSH em $vm (pode demorar 1-2 min)..."
  while (( SECONDS < deadline )); do
    if ssh_cmd "$vm" "echo ok" 2>/dev/null | grep -q ok; then
      log "SSH disponível."
      return 0
    fi
    printf '.'
    sleep 10
  done
  printf '\n'
  warn "SSH nao ficou disponivel em $vm no tempo esperado."
  return 1
}

wait_for_container() {
  local vm="$1" container="$2" mode="${3:-healthy}"
  local deadline=$(( SECONDS + 240 ))
  log "A aguardar $container ($mode) em $vm..."
  while (( SECONDS < deadline )); do
    local val
    if [[ "$mode" == "healthy" ]]; then
      val="$(ssh_cmd "$vm" "sudo docker inspect --format='{{.State.Health.Status}}' $container 2>/dev/null || echo pending" 2>/dev/null || echo pending)"
      [[ "$val" == "healthy" ]] && { log "$container healthy."; return 0; }
    else
      val="$(ssh_cmd "$vm" "sudo docker inspect --format='{{.State.Running}}' $container 2>/dev/null || echo false" 2>/dev/null || echo false)"
      [[ "$val" == "true" ]] && { log "$container a correr."; return 0; }
    fi
    printf '.'
    sleep 8
  done
  printf '\n'
  warn "Timeout a aguardar $container em $vm."
  return 1
}

ensure_firewall_rule() {
  # Regra INGRESS: db-2 aceita ligações de db-1
  if gcloud compute firewall-rules describe ptir-allow-db-internal \
      --project="$PROJECT" --format='value(name)' 2>/dev/null | grep -q .; then
    log "Regra de firewall ptir-allow-db-internal já existe."
  else
    log "A criar regra INGRESS para comunicação MongoDB entre VMs de BD..."
    gcloud compute firewall-rules create ptir-allow-db-internal \
      --project="$PROJECT" \
      --network=default \
      --allow=tcp:27017-27019 \
      --source-tags=ptir-db \
      --target-tags=ptir-db \
      --description="MongoDB replica set: comunicacao ingress entre ptir-db-1 e ptir-db-2" \
      --quiet
    log "Regra INGRESS criada."
  fi

  # Regra EGRESS: db-1 pode iniciar ligações para db-2 (necessário pois há deny-all egress)
  if gcloud compute firewall-rules describe ptir-allow-db-egress-internal \
      --project="$PROJECT" --format='value(name)' 2>/dev/null | grep -q .; then
    log "Regra de firewall ptir-allow-db-egress-internal já existe."
  else
    log "A criar regra EGRESS para comunicação MongoDB entre VMs de BD..."
    gcloud compute firewall-rules create ptir-allow-db-egress-internal \
      --project="$PROJECT" \
      --network=default \
      --direction=EGRESS \
      --allow=tcp:27017-27019 \
      --destination-ranges=10.154.0.0/20 \
      --target-tags=ptir-db \
      --description="MongoDB replica set: egress db VMs para outras db VMs" \
      --priority=900 \
      --quiet
    log "Regra EGRESS criada."
  fi
}

prepare_db2_containers() {
  log "A preparar containers MongoDB em $DB2_VM (fresh, sem rs local)..."

  # Parar tudo e limpar volumes para garantir instâncias fresh (sem rs config anterior)
  ssh_cmd "$DB2_VM" "
    cd '$APP_DIR'
    sudo docker compose -p '$COMPOSE_PROJECT' \
      -f docker-compose.vm-networks.yml \
      -f docker-compose.database.yml \
      -f docker-compose.database-vm.yml \
      down --volumes 2>/dev/null || true

    echo 'A arrancar mongo-backup e mongo-arbiter fresh em $DB2_IP...'
    sudo env MONGO_BIND_IP='$DB2_IP' MONGO_REPLICA_HOST='$DB2_IP' \
    docker compose -p '$COMPOSE_PROJECT' \
      -f docker-compose.vm-networks.yml \
      -f docker-compose.database.yml \
      -f docker-compose.database-vm.yml \
      up -d mongo-backup mongo-arbiter
  " || fail "Erro ao preparar containers em $DB2_VM."
}

reconfigure_replica_set() {
  log "A reconfigurar rs0 para distribuir membros entre db-1 e db-2..."

  # Verificar se já está reconfigurado (idempotência)
  local current_backup
  current_backup="$(ssh_cmd "$DB1_VM" "
    sudo docker exec mongo-primary mongosh --quiet --eval '
      try {
        const m = rs.conf().members.find(x => x._id === 1);
        print(m ? m.host : \"\");
      } catch(e) { print(\"\"); }
    ' 2>/dev/null
  " 2>/dev/null || echo "")"

  if [[ "$current_backup" == "$DB2_BACKUP_ADDR" ]]; then
    log "Replica set já aponta para $DB2_VM. Nada a alterar."
    return 0
  fi

  log "  Membro backup: $current_backup → $DB2_BACKUP_ADDR"
  log "  Membro arbiter: → $DB2_ARBITER_ADDR"

  ssh_cmd "$DB1_VM" "
    sudo docker exec mongo-primary mongosh --quiet --eval '
      const cfg = rs.conf();
      cfg.members.forEach((m) => {
        if (m._id === 1) m.host = \"$DB2_BACKUP_ADDR\";
        if (m._id === 2) m.host = \"$DB2_ARBITER_ADDR\";
      });
      const r = rs.reconfig(cfg);
      print(\"rs.reconfig ok: \" + (r.ok === 1));
    ' 2>/dev/null
  " || fail "Erro ao reconfigurar replica set em $DB1_VM."

  log "A aguardar estabilização do replica set (~20s)..."
  sleep 20

  log "A parar mongo-backup e mongo-arbiter em $DB1_VM (movidos para db-2)..."
  ssh_cmd "$DB1_VM" "
    sudo docker stop mongo-backup mongo-arbiter 2>/dev/null || true
  " || warn "Não foi possível parar containers antigos em $DB1_VM."
}

show_rs_status() {
  local vm="$1"
  ssh_cmd "$vm" "
    sudo docker exec mongo-primary mongosh --quiet --eval '
      try {
        const s = rs.status();
        print(\"Replica set: \" + s.set);
        s.members.forEach((m) => print(\"  \" + m.name + \" -> \" + m.stateStr));
      } catch(e) { print(\"rs.status() indisponivel: \" + e.message); }
    ' 2>/dev/null
  " 2>/dev/null || warn "Não foi possível obter estado do replica set."
}

main() {
  command -v gcloud >/dev/null 2>&1 || fail "gcloud não encontrado. Instala o Google Cloud SDK."
  vm_exists "$DB1_VM" || fail "VM $DB1_VM não existe. Executa primeiro: ./scripts/db/create_db_primary.sh"

  log "=== Criar base de dados de reserva: $DB2_VM (${DB2_IP}) ==="
  log ""

  ensure_firewall_rule

  # Detetar modo pós-failover: db-2 assumiu PRIMARY após db-1 ter falhado
  if vm_exists "$DB2_VM" && vm_running "$DB2_VM"; then
    local _is_db2_primary
    _is_db2_primary="$(ssh_cmd "$DB2_VM" \
      "sudo docker exec mongo-backup mongosh --quiet --eval \
        'try { print(db.hello().isWritablePrimary ? \"yes\" : \"no\"); } catch(e) { print(\"no\"); }' \
       2>/dev/null || echo no" 2>/dev/null || echo no)"
    if [[ "$_is_db2_primary" == *"yes"* ]]; then
      log "Modo pós-failover: db-2 (mongo-backup) é PRIMARY."
      log "A restaurar db-1 como SECONDARY — os dados de db-2 são preservados."
      if ! vm_running "$DB1_VM"; then
        log "A arrancar $DB1_VM..."
        gcloud compute instances start "$DB1_VM" \
          --project="$PROJECT" --zone="$ZONE" --async --quiet
        wait_for_vm_running "$DB1_VM" || fail "VM $DB1_VM não ficou RUNNING."
      fi
      wait_for_ssh "$DB1_VM" || fail "SSH indisponível em $DB1_VM."
      log "A aguardar que mongo-primary em $DB1_VM rejunte rs0 como SECONDARY (~30s)..."
      local _dl=$(( SECONDS + 120 ))
      while (( SECONDS < _dl )); do
        local _st
        _st="$(ssh_cmd "$DB1_VM" \
          "sudo docker exec mongo-primary mongosh --quiet --eval \
            'try { print(rs.status().myState); } catch(e) { print(0); }' \
           2>/dev/null || echo 0" 2>/dev/null || echo 0)"
        if [[ "$_st" == *"2"* ]]; then
          log "mongo-primary em $DB1_VM é agora SECONDARY."; break
        fi
        printf '.'
        sleep 10
      done
      printf '\n'
      log ""
      log "=== Estado final do replica set rs0 ==="
      ssh_cmd "$DB2_VM" \
        "sudo docker exec mongo-backup mongosh --quiet --eval \
          'try { const s = rs.status(); print(\"Replica set: \" + s.set); s.members.forEach(m => print(\"  \" + m.name + \" -> \" + m.stateStr)); } catch(e) { print(e.message); }' \
         2>/dev/null" 2>/dev/null || true
      log ""
      log "=== Recuperação pós-failover concluída ==="
      log "  db-2 ($DB2_IP) : mongo-backup  → PRIMARY"
      log "  db-1 ($DB1_IP) : mongo-primary → SECONDARY"
      log "  db-2 ($DB2_IP) : mongo-arbiter → ARBITER"
      log ""
      log "Para promover formalmente db-1 de volta a PRIMARY: ./scripts/db/promote_db_backup.sh"
      return 0
    fi
  fi

  # Modo normal: db-1 deve estar a correr como PRIMARY
  vm_running "$DB1_VM" || fail "VM $DB1_VM não está a correr. Executa primeiro: ./scripts/db/create_db_primary.sh"

  if vm_exists "$DB2_VM"; then
    if vm_running "$DB2_VM"; then
      log "VM $DB2_VM já está a correr. Nada a fazer."
      exit 0
    else
      log "VM $DB2_VM existe mas está parada. A arrancar..."
      gcloud compute instances start "$DB2_VM" \
        --project="$PROJECT" --zone="$ZONE" --async --quiet
      wait_for_vm_running "$DB2_VM" || fail "VM $DB2_VM não ficou RUNNING."
    fi
  else
    log "A criar VM $DB2_VM a partir do template $DB_TEMPLATE..."
    create_db2_vm
  fi

  if ! db2_metadata_complete; then
    warn "VM $DB2_VM nao tem metadata PTIR completa. A recriar a VM de reserva..."
    gcloud compute instances delete "$DB2_VM" \
      --project="$PROJECT" --zone="$ZONE" --quiet
    create_db2_vm
  fi

  if ! wait_for_ssh "$DB2_VM"; then
    warn "VM $DB2_VM nao esta acessivel por SSH. A recriar a VM de reserva..."
    gcloud compute instances delete "$DB2_VM" \
      --project="$PROJECT" --zone="$ZONE" --quiet
    create_db2_vm
    wait_for_ssh "$DB2_VM" || fail "SSH continuou indisponivel apos recriar $DB2_VM."
  fi

  apply_db2_metadata

  if ! wait_for_db2_bootstrap; then
    warn "VM $DB2_VM existe mas nao tem bootstrap PTIR valido. A recriar a VM de reserva..."
    gcloud compute instances delete "$DB2_VM" \
      --project="$PROJECT" --zone="$ZONE" --quiet
    create_db2_vm
    wait_for_ssh "$DB2_VM" || fail "SSH continuou indisponivel apos recriar $DB2_VM."
    wait_for_db2_bootstrap || fail "Bootstrap PTIR continuou indisponivel apos recriar $DB2_VM."
  fi

  # Aguardar que o template inicie os containers antes de os reconfigurar
  wait_for_container "$DB2_VM" "mongo-backup" "running" || true

  prepare_db2_containers

  wait_for_container "$DB2_VM" "mongo-backup" "healthy" || warn "Continuando mesmo assim..."

  reconfigure_replica_set

  log ""
  log "=== Estado final do replica set rs0 ==="
  show_rs_status "$DB1_VM"

  log ""
  log "=== Base de dados de reserva pronta ==="
  log "  db-1 ($DB1_IP) : mongo-primary  → PRIMARY"
  log "  db-2 ($DB2_IP) : mongo-backup   → SECONDARY"
  log "  db-2 ($DB2_IP) : mongo-arbiter  → ARBITER"
  log ""
  log "  Failover automático: se $DB1_VM cair, db-2 elege mongo-backup"
  log "  como PRIMARY em ~10-30s sem qualquer intervenção manual."
  log ""
  log "Para simular falha: ./scripts/db/kill_db_primary.sh"
}

main "$@"
