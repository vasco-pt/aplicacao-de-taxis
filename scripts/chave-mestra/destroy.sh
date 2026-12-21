#!/usr/bin/env bash
# Elimina as VMs PTIR do projeto GCP, preservando templates e IPs estaticos.
#
# Uso: ./scripts/chave-mestra/destroy.sh [--yes]
set -euo pipefail

PROJECT="o-teu-projeto-gcp"
ZONE="europe-west2-b"

# Inclui a convencao atual (*-w2) e a convencao antiga sem sufixo.
# Isto evita falhas por IP privado ocupado quando a demo e repetida.
KNOWN_VMS=(
  ptir-bastion
  ptir-lb-1
  ptir-lb-2
  ptir-app-1
  ptir-app-2
  ptir-app-3
  ptir-db-1
  ptir-db-2
  ptir-lb-1-w2
  ptir-lb-2-w2
  ptir-app-1-w2
  ptir-app-2-w2
  ptir-app-3-w2
  ptir-db-1-w2
  ptir-db-2-w2
)

log()  { printf '\n\033[1;31m[CHAVE-MESTRA] %s\033[0m\n' "$*"; }
info() { printf '  %s\n' "$*"; }

require_gcloud() {
  command -v gcloud >/dev/null 2>&1 || {
    printf 'ERRO: gcloud nao encontrado. Instala/autentica o Google Cloud SDK.\n' >&2
    exit 1
  }
}

vm_status() {
  gcloud compute instances describe "$1" \
    --project="$PROJECT" --zone="$ZONE" \
    --format='value(status)' 2>/dev/null || true
}

contains_vm() {
  local needle="$1"
  shift
  local item
  for item in "$@"; do
    [[ "$item" == "$needle" ]] && return 0
  done
  return 1
}

log "=== DESTRUICAO TOTAL DA INFRAESTRUTURA PTIR ==="
require_gcloud

to_delete=()

for vm in "${KNOWN_VMS[@]}"; do
  status="$(vm_status "$vm")"
  if [[ -n "$status" ]]; then
    to_delete+=("$vm")
  fi
done

# Apanha VMs dinamicas (app e lb) alem dos nomes conhecidos.
while IFS=$'\t' read -r name status; do
  [[ -z "${name:-}" ]] && continue
  if ! contains_vm "$name" "${to_delete[@]}"; then
    to_delete+=("$name")
  fi
done < <(
  gcloud compute instances list \
    --project="$PROJECT" --zones="$ZONE" \
    --filter="name~^ptir-app-[0-9] OR name~^ptir-lb-[0-9] OR name~^ptir-db-[0-9]" \
    --format='value(name,status)' 2>/dev/null || true
)

if [[ ${#to_delete[@]} -eq 0 ]]; then
  printf '\n\033[1;33m  Nenhuma VM encontrada. Nada a apagar.\033[0m\n\n'
  exit 0
fi

printf '\n\033[1;33m  VMs a eliminar:\033[0m\n'
for vm in "${to_delete[@]}"; do
  status="$(vm_status "$vm")"
  info "- $vm ($status)"
done

if [[ "${1:-}" != "--yes" ]]; then
  printf '\n\033[1;31m  ATENCAO: Esta operacao e irreversivel para as VMs.\033[0m\n'
  read -r -p "  Confirmas que queres apagar tudo? (yes/N): " confirm
  if [[ "$confirm" != "yes" ]]; then
    printf '  Cancelado.\n\n'
    exit 0
  fi
fi

log "A eliminar VMs..."
gcloud compute instances delete "${to_delete[@]}" \
  --project="$PROJECT" --zone="$ZONE" --quiet

printf '\n\033[1;32m============================================\033[0m\n'
printf '\033[1;32m  Todas as VMs eliminadas.\033[0m\n'
printf '\033[1;32m  Templates e IPs estaticos preservados.\033[0m\n'
printf '\033[1;32m  Para recriar: ./scripts/chave-mestra/setup.sh\033[0m\n'
printf '\033[1;32m============================================\033[0m\n\n'
