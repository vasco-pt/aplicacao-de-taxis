#!/usr/bin/env bash
# Constroi uma imagem GCloud "warm" (Docker + imagens base + imagens construidas
# em cache) e cria templates warm a partir dos templates frios existentes,
# trocando apenas a imagem de arranque.
#
# E ADITIVO E REVERSIVEL:
#   - Nao toca nas VMs a correr.
#   - Nao altera os templates frios (ptir-app/db/lb-template) — esses ficam como
#     fallback. Cria templates novos ptir-{app,db,lb}-template-warm.
#   - Cria uma imagem nova ptir-warm-<timestamp> (familia ptir-warm).
#
# Resultado: VMs criadas a partir dos templates warm arrancam em ~1 min em vez
# de ~5, porque o startup ja encontra Docker instalado e as imagens em cache.
# Isto permite cumprir a seccao 3.2 do enunciado (criar BDs + LBs + app ao vivo)
# dentro do slot de 15 min. Para usar: PTIR_TEMPLATE_SUFFIX=-warm ./scripts/chave-mestra/setup.sh
#
# Uso: ./scripts/gcloud/build-warm-image.sh
set -euo pipefail

PROJECT="o-teu-projeto-gcp"
ZONE="europe-west2-b"
REGION="europe-west2"
SUBNET="https://www.googleapis.com/compute/v1/projects/${PROJECT}/regions/${REGION}/subnetworks/default"

BUILDER="ptir-warm-builder"
BUILDER_IP="10.154.0.50"            # fora da topologia (.20-.29); nao colide
IMAGE="ptir-warm-$(date +%Y%m%d%H%M%S)"
IMAGE_FAMILY="ptir-warm"
ROLES=(app db lb)

SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
ROOT="$(cd "$SCRIPT_DIR/../.." && pwd)"
BUILDER_STARTUP="$ROOT/scripts/setup/warm-builder-startup.sh"
WORK="$(mktemp -d)"
trap 'rm -rf "$WORK"' EXIT

log()  { printf '\n\033[1;36m[warm] %s\033[0m\n' "$*"; }
info() { printf '       %s\n' "$*"; }
fail() { printf '\n\033[1;31m[warm] ERRO: %s\033[0m\n' "$*" >&2; exit 1; }

command -v gcloud >/dev/null 2>&1 || fail "gcloud nao encontrado."
[[ -f "$BUILDER_STARTUP" ]] || fail "Falta $BUILDER_STARTUP"

# --- 1. Descobrir o artefacto a usar (o mesmo das VMs reais) -----------------
log "[1/6] A obter bucket/objeto do artefacto a partir de ptir-app-template..."
read_meta_value() { # <template> <key>
  gcloud compute instance-templates describe "$1" --project="$PROJECT" \
    --flatten="properties.metadata.items[]" \
    --format="value[separator='@@@'](properties.metadata.items.key, properties.metadata.items.value)" \
    | awk -F'@@@' -v k="$2" '$1==k {print substr($0, length($1)+4); exit}'
}
ART_BUCKET="$(read_meta_value ptir-app-template ptir-artifact-bucket)"
ART_OBJECT="$(read_meta_value ptir-app-template ptir-artifact-object)"
[[ -n "$ART_BUCKET" && -n "$ART_OBJECT" ]] || fail "Nao consegui ler ptir-artifact-bucket/object."
info "bucket: $ART_BUCKET"
info "objeto: $ART_OBJECT"

# --- 2. Criar a VM builder efemera ------------------------------------------
log "[2/6] A criar VM efemera '$BUILDER' (com IP externo para pull de imagens)..."
if gcloud compute instances describe "$BUILDER" --project="$PROJECT" --zone="$ZONE" \
     --format='value(name)' >/dev/null 2>&1; then
  info "Builder antigo encontrado; a apagar primeiro..."
  gcloud compute instances delete "$BUILDER" --project="$PROJECT" --zone="$ZONE" --quiet
fi

gcloud compute instances create "$BUILDER" \
  --project="$PROJECT" \
  --zone="$ZONE" \
  --machine-type=e2-medium \
  --image-family=ubuntu-2204-lts \
  --image-project=ubuntu-os-cloud \
  --boot-disk-size=20GB \
  --subnet="$SUBNET" \
  --private-network-ip="$BUILDER_IP" \
  --scopes=cloud-platform \
  --metadata=enable-guest-attributes=TRUE,ptir-artifact-bucket="$ART_BUCKET",ptir-artifact-object="$ART_OBJECT" \
  --metadata-from-file=startup-script="$BUILDER_STARTUP" \
  --quiet

# --- 3. Esperar que o builder termine o pre-aquecimento ----------------------
log "[3/6] A aguardar o pre-aquecimento (instalar Docker + pull + build)..."
info "Isto demora ~8-12 min. O builder desliga-se sozinho quando acaba."
deadline=$(( SECONDS + 1500 ))   # 25 min
status=""
while (( SECONDS < deadline )); do
  vm_status="$(gcloud compute instances describe "$BUILDER" \
    --project="$PROJECT" --zone="$ZONE" --format='value(status)' 2>/dev/null || echo '')"
  if [[ "$vm_status" == "TERMINATED" || "$vm_status" == "STOPPED" ]]; then
    status="stopped"
    break
  fi
  printf '.'
  sleep 15
done
printf '\n'
[[ "$status" == "stopped" ]] || fail "Builder nao terminou a tempo. Ver: gcloud compute instances get-serial-port-output $BUILDER --zone=$ZONE"

# Confirmar SUCESSO via guest attribute, com fallback para o serial log.
warm_status="$(gcloud compute instances get-guest-attributes "$BUILDER" \
  --project="$PROJECT" --zone="$ZONE" --query-path=ptir/warm-status \
  --format='value(VALUE)' 2>/dev/null || echo '')"
if [[ "$warm_status" != "ok" ]]; then
  if gcloud compute instances get-serial-port-output "$BUILDER" \
       --project="$PROJECT" --zone="$ZONE" 2>/dev/null | grep -q 'Estado final: ok'; then
    warm_status="ok"
  fi
fi
[[ "$warm_status" == "ok" ]] || fail "Pre-aquecimento falhou. Ver serial log do builder."
info "Pre-aquecimento concluido com sucesso."

# --- 4. Capturar a imagem warm a partir do disco do builder ------------------
log "[4/6] A criar a imagem '$IMAGE' (familia $IMAGE_FAMILY)..."
gcloud compute images create "$IMAGE" \
  --project="$PROJECT" \
  --source-disk="$BUILDER" \
  --source-disk-zone="$ZONE" \
  --family="$IMAGE_FAMILY" \
  --force \
  --quiet
info "Imagem criada."

log "A apagar a VM builder (a imagem ja foi capturada)..."
gcloud compute instances delete "$BUILDER" --project="$PROJECT" --zone="$ZONE" --quiet

# --- 5. Clonar templates frios -> templates warm -----------------------------
log "[5/6] A criar templates warm a partir dos templates frios..."
clone_template() { # <role>
  local role="$1"
  local src="ptir-${role}-template"
  local dst="ptir-${role}-template-warm"
  local all="$WORK/${role}-all.txt"
  local startup="$WORK/${role}-startup.sh"
  local meta_file="$WORK/${role}-meta.txt"

  gcloud compute instance-templates describe "$src" --project="$PROJECT" \
    --flatten="properties.metadata.items[]" \
    --format="value[separator='@@@'](properties.metadata.items.key, properties.metadata.items.value)" > "$all"

  # Pares de metadata (exclui o startup-script, que e multilinha).
  grep -E '^[A-Za-z0-9_-]+@@@' "$all" | grep -v '^startup-script@@@' \
    | sed 's/@@@/=/' > "$meta_file"

  # startup-script: tudo a partir do marcador (e o ultimo item, ordem alfabetica).
  awk '
    /^startup-script@@@/ { f=1; sub(/^startup-script@@@/, ""); print; next }
    f { print }
  ' "$all" > "$startup"
  [[ -s "$startup" ]] || fail "startup-script vazio para $role"
  head -1 "$startup" | grep -q '^#!' || fail "startup-script de $role nao comeca por shebang"

  local meta tags ext netif
  meta="$(paste -sd, "$meta_file")"
  tags="$(gcloud compute instance-templates describe "$src" --project="$PROJECT" \
    --format='value(properties.tags.items[])' | paste -sd, -)"
  ext="$(gcloud compute instance-templates describe "$src" --project="$PROJECT" \
    --format='value(properties.networkInterfaces[0].accessConfigs[0].type)')"
  if [[ -n "$ext" ]]; then
    netif="network=default,subnet=${SUBNET}"
  else
    netif="network=default,subnet=${SUBNET},no-address"
  fi

  info "$dst  (tags=$tags, ip-externo=$([[ -n "$ext" ]] && echo sim || echo nao))"

  gcloud compute instance-templates delete "$dst" --project="$PROJECT" --quiet >/dev/null 2>&1 || true
  gcloud compute instance-templates create "$dst" \
    --project="$PROJECT" \
    --machine-type=e2-medium \
    --image="$IMAGE" --image-project="$PROJECT" \
    --boot-disk-size=20GB \
    --network-interface="$netif" \
    --tags="$tags" \
    --scopes=cloud-platform \
    --metadata="$meta" \
    --metadata-from-file=startup-script="$startup" \
    --quiet
}
for role in "${ROLES[@]}"; do clone_template "$role"; done

# --- 6. Verificar que warm == frio (excepto imagem) --------------------------
log "[6/6] A verificar a fidelidade dos templates warm..."
verify_template() { # <role>
  local role="$1" ok=1
  local src="ptir-${role}-template" dst="ptir-${role}-template-warm"

  local cold_tags warm_tags cold_meta warm_meta cold_ext warm_ext warm_img
  cold_tags="$(gcloud compute instance-templates describe "$src" --project="$PROJECT" --format='value(properties.tags.items[])' | paste -sd, -)"
  warm_tags="$(gcloud compute instance-templates describe "$dst" --project="$PROJECT" --format='value(properties.tags.items[])' | paste -sd, -)"
  cold_meta="$(gcloud compute instance-templates describe "$src" --project="$PROJECT" --flatten='properties.metadata.items[]' --format="value[separator='@@@'](properties.metadata.items.key, properties.metadata.items.value)" | grep -E '^[A-Za-z0-9_-]+@@@' | grep -v '^startup-script@@@' | sort)"
  warm_meta="$(gcloud compute instance-templates describe "$dst" --project="$PROJECT" --flatten='properties.metadata.items[]' --format="value[separator='@@@'](properties.metadata.items.key, properties.metadata.items.value)" | grep -E '^[A-Za-z0-9_-]+@@@' | grep -v '^startup-script@@@' | sort)"
  cold_ext="$(gcloud compute instance-templates describe "$src" --project="$PROJECT" --format='value(properties.networkInterfaces[0].accessConfigs[0].type)')"
  warm_ext="$(gcloud compute instance-templates describe "$dst" --project="$PROJECT" --format='value(properties.networkInterfaces[0].accessConfigs[0].type)')"
  warm_img="$(gcloud compute instance-templates describe "$dst" --project="$PROJECT" --format='value(properties.disks[0].initializeParams.sourceImage)')"

  [[ "$cold_tags" == "$warm_tags" ]] || { printf '  [%s] tags DIFEREM: %s != %s\n' "$role" "$cold_tags" "$warm_tags"; ok=0; }
  [[ "$cold_meta" == "$warm_meta" ]] || { printf '  [%s] metadata DIFERE\n' "$role"; diff <(echo "$cold_meta") <(echo "$warm_meta") || true; ok=0; }
  [[ "$cold_ext" == "$warm_ext" ]]   || { printf '  [%s] ip-externo DIFERE: %s != %s\n' "$role" "$cold_ext" "$warm_ext"; ok=0; }
  echo "$warm_img" | grep -q "$IMAGE" || { printf '  [%s] imagem warm errada: %s\n' "$role" "$warm_img"; ok=0; }

  if [[ "$ok" == 1 ]]; then
    printf '  [%s] OK — tags+metadata+rede iguais ao frio, imagem=%s\n' "$role" "$IMAGE"
  else
    return 1
  fi
}
verify_ok=1
for role in "${ROLES[@]}"; do verify_template "$role" || verify_ok=0; done
[[ "$verify_ok" == 1 ]] || fail "Verificacao falhou — NAO usar os templates warm ate corrigir."

printf '\n\033[1;32m============================================================\033[0m\n'
printf '\033[1;32m  Imagem warm: %s (familia %s)\033[0m\n' "$IMAGE" "$IMAGE_FAMILY"
printf '\033[1;32m  Templates:   ptir-{app,db,lb}-template-warm\033[0m\n'
printf '\033[1;32m  Usar na demo:\033[0m\n'
printf '\033[1;32m    PTIR_TEMPLATE_SUFFIX=-warm ./scripts/chave-mestra/setup.sh\033[0m\n'
printf '\033[1;32m  Os templates frios continuam intactos como fallback.\033[0m\n'
printf '\033[1;32m============================================================\033[0m\n\n'
