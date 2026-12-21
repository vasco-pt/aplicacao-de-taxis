#!/usr/bin/env bash
# Cria ou arranca a VM bastion administrativa no GCP.
#
# Uso: ./bastion/scripts/create_bastion.sh
set -euo pipefail

PROJECT="o-teu-projeto-gcp"
ZONE="europe-west2-b"
BASTION_VM="ptir-bastion"
BASTION_TEMPLATE="ptir-bastion-template"
BASTION_PRIVATE_IP="10.154.0.20"
BASTION_STATIC_EXT_IP="ptir-bastion-static-ip"

log()  { printf '[%s] %s\n' "$(date '+%H:%M:%S')" "$*"; }
fail() { printf '[%s] ERRO: %s\n' "$(date '+%H:%M:%S')" "$*" >&2; exit 1; }

vm_exists() {
  gcloud compute instances describe "$BASTION_VM" \
    --project="$PROJECT" --zone="$ZONE" \
    --format='value(name)' 2>/dev/null | grep -q .
}

vm_status() {
  gcloud compute instances describe "$BASTION_VM" \
    --project="$PROJECT" --zone="$ZONE" \
    --format='value(status)' 2>/dev/null || echo "INEXISTENTE"
}

main() {
  command -v gcloud >/dev/null 2>&1 || fail "gcloud nao encontrado. Instala o Google Cloud SDK."

  log "=== Criar bastion administrativo: $BASTION_VM ==="

  if vm_exists; then
    local status
    status="$(vm_status)"
    case "$status" in
      RUNNING)
        log "VM $BASTION_VM ja esta a correr."
        ;;
      TERMINATED|STOPPED)
        log "VM $BASTION_VM existe mas esta parada. A arrancar..."
        gcloud compute instances start "$BASTION_VM" \
          --project="$PROJECT" --zone="$ZONE" --quiet
        ;;
      *)
        fail "Estado inesperado da VM $BASTION_VM: $status"
        ;;
    esac
  else
    log "A criar VM $BASTION_VM a partir do template $BASTION_TEMPLATE..."
    gcloud compute instances create "$BASTION_VM" \
      --project="$PROJECT" \
      --zone="$ZONE" \
      --source-instance-template="$BASTION_TEMPLATE" \
      --private-network-ip="$BASTION_PRIVATE_IP" \
      --address="$BASTION_STATIC_EXT_IP" \
      --quiet
  fi

  log ""
  log "=== Bastion pronto ==="
  log "  VM       : $BASTION_VM"
  log "  IP priv. : $BASTION_PRIVATE_IP"
  log "  IP pub.  : $BASTION_STATIC_EXT_IP"
}

main "$@"
