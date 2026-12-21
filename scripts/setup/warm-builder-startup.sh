#!/usr/bin/env bash
# Startup script da VM efemera "ptir-warm-builder".
#
# Objetivo: pre-aquecer uma imagem GCloud. Esta VM instala o Docker, descarrega
# o artefacto do bucket, faz pull das imagens base (mongo/redis) e build das
# imagens construidas (backend, nginx). Tudo isto fica em cache no disco, que
# depois e capturado como imagem "warm". VMs criadas a partir dessa imagem
# arrancam em ~1 min em vez de ~5, porque o startup normal (scripts/setup/
# gcloud-startup.sh) ja encontra Docker instalado e as imagens em cache.
#
# A VM escreve o estado final no guest attribute ptir/warm-status (ok|fail) e
# desliga-se sempre no fim, para que o orquestrador saiba quando capturar a
# imagem. NAO arranca os servicos — so prepara as imagens.
set -uo pipefail

LOG_FILE="/var/log/ptir-warm-build.log"
APP_DIR="/opt/ptir-taxi-system"
ARCHIVE_PATH="/tmp/ptir-taxi-system.tar.gz"
METADATA_ROOT="http://metadata.google.internal/computeMetadata/v1"

mkdir -p "$(dirname "$LOG_FILE")"
exec > >(tee -a "$LOG_FILE") 2>&1

log() { printf '[warm-builder] %s\n' "$*"; }

metadata() {
  curl -fsS -H "Metadata-Flavor: Google" "${METADATA_ROOT}/$1" 2>/dev/null || true
}

set_status() {
  # Best-effort: requer enable-guest-attributes=TRUE na VM.
  curl -fsS -X PUT --data "$1" \
    -H "Metadata-Flavor: Google" \
    "${METADATA_ROOT}/instance/guest-attributes/ptir/warm-status" >/dev/null 2>&1 || true
}

finish() {
  local status="$1"
  log "Estado final: ${status}. A desligar a VM."
  set_status "$status"
  # Da tempo ao orquestrador / logs antes de desligar.
  sync
  shutdown -h +1 "ptir warm build ${status}" || poweroff || true
}

install_compose_plugin() {
  # docker-compose-plugin nao esta nos repos do Ubuntu; vem do repo da Docker.
  # Se o apt nao o tiver, descarrega o binario oficial (a VM tem IP externo).
  local arch path version="v2.27.1"
  case "$(uname -m)" in
    x86_64|amd64) arch="x86_64" ;;
    aarch64|arm64) arch="aarch64" ;;
    *) return 1 ;;
  esac
  path="/usr/local/lib/docker/cli-plugins/docker-compose"
  log "A instalar Docker Compose ${version} a partir do GitHub..."
  mkdir -p "$(dirname "$path")"
  curl -fsSL "https://github.com/docker/compose/releases/download/${version}/docker-compose-linux-${arch}" -o "$path" || return 1
  chmod +x "$path"
  ln -sf "$path" /usr/local/bin/docker-compose
}

main() {
  log "=== Inicio do pre-aquecimento da imagem ==="

  export DEBIAN_FRONTEND=noninteractive
  log "A instalar Docker e dependencias..."
  apt-get update || { finish fail; exit 1; }
  apt-get install -y software-properties-common || true
  add-apt-repository -y universe || true
  apt-get update || true
  apt-get install -y curl tar openssl docker.io || { finish fail; exit 1; }

  # Plugin compose: tenta apt (repo Docker, pode nao existir no Ubuntu), senao
  # cai para o binario oficial do GitHub.
  if ! docker compose version >/dev/null 2>&1; then
    apt-get install -y docker-compose-plugin 2>/dev/null \
      || install_compose_plugin \
      || { log "Falha a instalar o Docker Compose."; finish fail; exit 1; }
  fi

  systemctl enable docker || true
  systemctl start docker || true
  if ! docker info >/dev/null 2>&1; then
    log "Docker nao arrancou."
    finish fail; exit 1
  fi

  local bucket object token
  bucket="$(metadata instance/attributes/ptir-artifact-bucket)"
  object="$(metadata instance/attributes/ptir-artifact-object)"
  if [[ -z "$bucket" || -z "$object" ]]; then
    log "Metadata ptir-artifact-bucket/ptir-artifact-object em falta."
    finish fail; exit 1
  fi

  token="$(metadata instance/service-accounts/default/token \
    | sed -n 's/.*"access_token"[[:space:]]*:[[:space:]]*"\([^"]*\)".*/\1/p')"
  if [[ -z "$token" ]]; then
    log "Nao foi possivel obter token da service account."
    finish fail; exit 1
  fi

  log "A descarregar artefacto gs://${bucket}/${object}..."
  if ! curl -fL -H "Authorization: Bearer ${token}" \
      "https://storage.googleapis.com/storage/v1/b/${bucket}/o/${object}?alt=media" \
      -o "$ARCHIVE_PATH"; then
    log "Falha a descarregar o artefacto."
    finish fail; exit 1
  fi

  rm -rf "$APP_DIR"
  mkdir -p "$APP_DIR"
  tar -xzf "$ARCHIVE_PATH" -C "$APP_DIR" || { finish fail; exit 1; }
  cd "$APP_DIR" || { finish fail; exit 1; }

  log "A fazer pull das imagens base (mongo:7, redis:7-alpine)..."
  docker pull mongo:7 || { finish fail; exit 1; }
  docker pull redis:7-alpine || { finish fail; exit 1; }

  log "A construir a imagem do backend..."
  docker compose -p ptir \
    -f docker-compose.vm-networks.yml \
    -f docker-compose.backends.yml \
    -f docker-compose.backend-vm.yml \
    build backend-1 backend-2 || { finish fail; exit 1; }

  log "A construir a imagem do nginx/LB..."
  docker compose -p ptir \
    -f docker-compose.vm-networks.yml \
    -f docker-compose.load-balancers.yml \
    -f docker-compose.nginx-vm.yml \
    build lb-1 || { finish fail; exit 1; }

  log "A limpar lixo de build (mantendo cache de layers e imagens)..."
  docker container prune -f >/dev/null 2>&1 || true
  apt-get clean || true

  log "Imagens em cache:"
  docker images || true

  finish ok
}

main "$@"
