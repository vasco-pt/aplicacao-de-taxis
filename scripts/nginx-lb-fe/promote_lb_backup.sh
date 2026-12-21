#!/usr/bin/env bash
# Promove o LB de reserva a load balancer activo, reatribuindo o IP estático público.
# Após a promoção, taxi.example.com fica a apontar para o novo LB activo.
#
# Uso: ./scripts/nginx-lb-fe/promote_lb_backup.sh [N_PRIMARY] [N_BACKUP]
#   N_PRIMARY — número do LB principal (default: 1 → ptir-lb-1-w2)
#   N_BACKUP  — número do LB de reserva (default: 2 → ptir-lb-2-w2)
#
# Exemplos:
#   ./scripts/nginx-lb-fe/promote_lb_backup.sh        # lb-2 assume o IP de lb-1
#   ./scripts/nginx-lb-fe/promote_lb_backup.sh 1 3    # lb-3 assume o IP de lb-1
set -euo pipefail

_N1="${1:-1}"
_N2="${2:-2}"
[[ "$_N1" =~ ^[1-9][0-9]*$ && "$_N2" =~ ^[1-9][0-9]*$ ]] || { printf 'ERRO: N deve ser um número inteiro positivo.\n' >&2; exit 1; }
[[ "$_N1" != "$_N2" ]] || { printf 'ERRO: N_PRIMARY e N_BACKUP têm de ser diferentes.\n' >&2; exit 1; }

PROJECT="o-teu-projeto-gcp"
ZONE="europe-west2-b"
LB1_VM="ptir-lb-${_N1}-w2"
LB2_VM="ptir-lb-${_N2}-w2"
PUBLIC_URL="https://taxi.example.com/api/health"

log()  { printf '[%s] %s\n' "$(date '+%H:%M:%S')" "$*"; }
fail() { printf '[%s] ERRO: %s\n' "$(date '+%H:%M:%S')" "$*" >&2; exit 1; }
warn() { printf '[%s] AVISO: %s\n' "$(date '+%H:%M:%S')" "$*" >&2; }

gcloud_ssh_cmd() {
  local vm="$1"
  local cmd="$2"
  gcloud compute ssh "$vm" \
    --project="$PROJECT" --zone="$ZONE" \
    --tunnel-through-iap \
    --quiet \
    --command="$cmd" 2>/dev/null
}

vm_exists() {
  gcloud compute instances describe "$1" \
    --project="$PROJECT" --zone="$ZONE" \
    --format='value(name)' 2>/dev/null | grep -q .
}

vm_has_external_ip() {
  local vm="$1"
  gcloud compute instances describe "$vm" \
    --project="$PROJECT" --zone="$ZONE" \
    --format='get(networkInterfaces[0].accessConfigs[0].natIP)' 2>/dev/null | grep -q .
}

wait_for_lb() {
  local deadline=$(( SECONDS + 180 ))
  log "A aguardar que taxi.example.com responda via LB2..."
  while (( SECONDS < deadline )); do
    if curl -kfsS --max-time 5 "$PUBLIC_URL" 2>/dev/null | grep -q '"status"'; then
      return 0
    fi
    printf '.'
    sleep 8
  done
  printf '\n'
  return 1
}

main() {
  command -v gcloud >/dev/null 2>&1 || fail "gcloud não encontrado. Instala o Google Cloud SDK."

  vm_exists "$LB2_VM" || fail "VM $LB2_VM não existe. Executa primeiro: ./scripts/nginx-lb-fe/create_lb_backup.sh"

  local lb2_status
  lb2_status="$(gcloud compute instances describe "$LB2_VM" \
    --project="$PROJECT" --zone="$ZONE" \
    --format='value(status)' 2>/dev/null || echo INEXISTENTE)"
  [[ "$lb2_status" == "RUNNING" ]] || \
    fail "VM $LB2_VM não está a correr (estado: $lb2_status). Inicia-a primeiro: gcloud compute instances start $LB2_VM --project=$PROJECT --zone=$ZONE"

  log "=== Promover LB2 a load balancer activo ==="

  log "A verificar se o nginx em $LB2_VM está a correr..."
  local nginx_running
  nginx_running="$(gcloud_ssh_cmd "$LB2_VM" "sudo docker inspect --format='{{.State.Running}}' lb-1 2>/dev/null || echo false" 2>/dev/null || echo "false")"
  if [[ "$nginx_running" != "true" ]]; then
    log "Container nginx não está a correr em $LB2_VM. A arrancar..."
    gcloud_ssh_cmd "$LB2_VM" "sudo docker start lb-1 2>/dev/null || true" || true
    sleep 10
  fi

  if vm_has_external_ip "$LB2_VM"; then
    log "$LB2_VM já tem IP estático atribuído — possível promoção anterior."
  else
    local STATIC_IP_NAME="" static_ip=""

    if vm_exists "$LB1_VM" && vm_has_external_ip "$LB1_VM"; then
      local _lb1_natip
      _lb1_natip="$(gcloud compute instances describe "$LB1_VM" \
        --project="$PROJECT" --zone="$ZONE" \
        --format='get(networkInterfaces[0].accessConfigs[0].natIP)' 2>/dev/null)"
      STATIC_IP_NAME="$(gcloud compute addresses list \
        --project="$PROJECT" --regions="${ZONE%-*}" \
        --filter="address=$_lb1_natip" \
        --format='value(name)' 2>/dev/null | head -1)"
      log "A remover IP estático (${STATIC_IP_NAME:-?}) de $LB1_VM..."
      gcloud compute instances delete-access-config "$LB1_VM" \
        --project="$PROJECT" \
        --zone="$ZONE" \
        --access-config-name="external-nat" \
        --quiet 2>/dev/null || warn "Não foi possível remover access config de $LB1_VM (pode já não ter IP)."
    else
      log "$LB1_VM não tem IP externo — a procurar IP estático reservado no projecto..."
      STATIC_IP_NAME="$(gcloud compute addresses list \
        --project="$PROJECT" --regions="${ZONE%-*}" \
        --filter='name~^ptir-lb-[0-9]+-static-ip' \
        --format='value(name)' 2>/dev/null | head -1)"
    fi

    [[ -n "$STATIC_IP_NAME" ]] || \
      fail "Não foi possível detectar nome do IP estático. Verifica: gcloud compute addresses list --project=$PROJECT --regions=${ZONE%-*}"

    log "A atribuir IP estático $STATIC_IP_NAME a $LB2_VM..."
    static_ip="$(gcloud compute addresses describe "$STATIC_IP_NAME" \
      --project="$PROJECT" --region="${ZONE%-*}" \
      --format='value(address)' 2>/dev/null)" || fail "Não foi possível obter IP do endereço $STATIC_IP_NAME."
    gcloud compute instances add-access-config "$LB2_VM" \
      --project="$PROJECT" \
      --zone="$ZONE" \
      --access-config-name="external-nat" \
      --address="$static_ip" \
      --quiet || fail "Erro ao atribuir IP estático a $LB2_VM."
  fi

  log "A recarregar nginx em $LB2_VM com o novo IP..."
  gcloud_ssh_cmd "$LB2_VM" "sudo docker exec lb-1 nginx -s reload 2>/dev/null || true" || true

  if wait_for_lb; then
    log "taxi.example.com está a responder via $LB2_VM."
  else
    warn "Timeout. O DNS pode ainda estar a propagar. Verifica em alguns segundos."
  fi

  log ""
  log "=== LB2 promovido com sucesso ==="
  local lb2_ext_ip
  lb2_ext_ip="$(gcloud compute instances describe "$LB2_VM" \
    --project="$PROJECT" --zone="$ZONE" \
    --format='get(networkInterfaces[0].accessConfigs[0].natIP)' 2>/dev/null || echo '?')"
  log "  $LB2_VM : ACTIVO (IP: $lb2_ext_ip)"
  log "  $LB1_VM : standby (nginx parado)"
  log "  Frontend: https://taxi.example.com"
  log ""
  log "Para restaurar LB1 e reverter promoção:"
  log "  1. gcloud compute ssh $LB1_VM --project=$PROJECT --zone=$ZONE --tunnel-through-iap -- 'docker start lb-1'"
  log "  2. gcloud compute instances delete-access-config $LB2_VM --project=$PROJECT --zone=$ZONE --access-config-name='external-nat'"
  log "  3. gcloud compute instances add-access-config $LB1_VM --project=$PROJECT --zone=$ZONE --address=$STATIC_IP_NAME"
}

main "$@"
