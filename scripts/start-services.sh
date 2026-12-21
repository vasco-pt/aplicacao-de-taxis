#!/usr/bin/env bash
set -euo pipefail

PROJECT_ROOT="$(cd "$(dirname "$0")/.." && pwd)"
BASE_URL="https://localhost"
HEALTH_TIMEOUT_SECONDS=120
NO_BUILD=false
NO_DETACH=false
FORCE_SEED=false
SKIP_HEALTH_CHECK=false
RUN_DEMO_VALIDATION=false

usage() {
  cat <<'USAGE'
Uso: ./scripts/start-services.sh [opcoes]

Opcoes:
  --base-url <url>          URL publica local a validar (default: https://localhost)
  --health-timeout <seg>    Timeout do healthcheck (default: 120)
  --no-build                Nao reconstruir imagens
  --foreground              Executar compose em foreground
  --force-seed              Definir FORCE_SEED=true antes do arranque
  --skip-health-check       Nao esperar por /api/health
  --run-demo-validation     Executar scripts/validate-demo.ps1 se PowerShell existir
  -h, --help                Mostrar ajuda
USAGE
}

log() {
  printf '[US-00 AUTO.02] %s\n' "$*"
}

while [[ $# -gt 0 ]]; do
  case "$1" in
    --base-url)
      BASE_URL="${2:?URL em falta}"
      shift 2
      ;;
    --health-timeout)
      HEALTH_TIMEOUT_SECONDS="${2:?timeout em falta}"
      shift 2
      ;;
    --no-build)
      NO_BUILD=true
      shift
      ;;
    --foreground)
      NO_DETACH=true
      shift
      ;;
    --force-seed)
      FORCE_SEED=true
      shift
      ;;
    --skip-health-check)
      SKIP_HEALTH_CHECK=true
      shift
      ;;
    --run-demo-validation)
      RUN_DEMO_VALIDATION=true
      shift
      ;;
    -h|--help)
      usage
      exit 0
      ;;
    *)
      echo "Opcao desconhecida: $1" >&2
      usage
      exit 1
      ;;
  esac
done

BASE_URL="${BASE_URL%/}"

require_docker() {
  if ! command -v docker >/dev/null 2>&1; then
    echo "Docker nao encontrado no PATH." >&2
    exit 1
  fi

  docker info >/dev/null
  docker compose version >/dev/null
}

ensure_tls_certificate() {
  local cert_dir="$PROJECT_ROOT/lb/nginx/certs"
  if [[ -s "$cert_dir/fullchain.pem" && -s "$cert_dir/privkey.pem" ]]; then
    log "Certificado TLS local ja existe."
    return
  fi

  log "Certificado TLS local em falta. A gerar certificado self-signed..."
  "$PROJECT_ROOT/scripts/generate-local-tls-cert.sh"
}

wait_for_health() {
  local health_url="$BASE_URL/api/health"
  local deadline=$((SECONDS + HEALTH_TIMEOUT_SECONDS))

  if ! command -v curl >/dev/null 2>&1; then
    echo "curl e necessario para aguardar o healthcheck." >&2
    exit 1
  fi

  log "A aguardar healthcheck em $health_url..."
  while (( SECONDS < deadline )); do
    if curl -kfsS "$health_url" >/tmp/ptir-health.json 2>/dev/null; then
      if grep -q '"status"[[:space:]]*:[[:space:]]*"ok"' /tmp/ptir-health.json; then
        log "Healthcheck OK."
        rm -f /tmp/ptir-health.json
        return
      fi
    fi
    sleep 3
  done

  rm -f /tmp/ptir-health.json
  echo "Timeout a aguardar /api/health em $health_url." >&2
  exit 1
}

run_demo_validation() {
  local powershell_cmd=""

  if command -v pwsh >/dev/null 2>&1; then
    powershell_cmd="pwsh"
  elif command -v powershell >/dev/null 2>&1; then
    powershell_cmd="powershell"
  fi

  if [[ -z "$powershell_cmd" ]]; then
    echo "PowerShell nao encontrado; nao foi possivel executar validate-demo.ps1." >&2
    exit 1
  fi

  "$powershell_cmd" -NoProfile -ExecutionPolicy Bypass \
    -File "$PROJECT_ROOT/scripts/validate-demo.ps1" \
    -BaseUrl "$BASE_URL" \
    -SkipCertificateCheck
}

cd "$PROJECT_ROOT"

log "A validar Docker e Docker Compose..."
require_docker
ensure_tls_certificate

if [[ "$FORCE_SEED" == true ]]; then
  log "FORCE_SEED=true ativo para recriar dados de demonstracao."
  export FORCE_SEED=true
fi

log "A validar configuracao Docker Compose..."
"$PROJECT_ROOT/scripts/compose-local.sh" config --quiet

up_args=(up)
if [[ "$NO_BUILD" == false ]]; then
  up_args+=(--build)
fi
if [[ "$NO_DETACH" == false ]]; then
  up_args+=(-d)
fi

log "A arrancar servicos locais..."
"$PROJECT_ROOT/scripts/compose-local.sh" "${up_args[@]}"

if [[ "$SKIP_HEALTH_CHECK" == false ]]; then
  wait_for_health
fi

if [[ "$RUN_DEMO_VALIDATION" == true ]]; then
  log "A executar validacao funcional da demo..."
  run_demo_validation
fi

log "Servicos prontos."
printf 'Frontend principal: %s\n' "$BASE_URL"
printf 'Healthcheck: %s/api/health\n' "$BASE_URL"
printf 'LB standby local: https://127.0.0.1:8443\n'
