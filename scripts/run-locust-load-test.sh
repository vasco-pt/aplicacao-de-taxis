#!/usr/bin/env bash
# Testes de carga com Locust contra o sistema em GCP (taxi.example.com).
# Corre a partir do PC local — não requer acesso às VMs.
#
# Uso:
#   ./scripts/run-locust-load-test.sh [opções]
#
# Opções:
#   --url URL         URL alvo (default: https://taxi.example.com)
#   --users N         Número de utilizadores simultâneos (default: 20)
#   --spawn-rate N    Utilizadores por segundo no arranque (default: 5)
#   --run-time T      Duração do teste, ex: 1m, 30s, 2m (default: 2m)
#   --web-ui          Abre interface web em http://localhost:8089 (interativo)
#   --docker          Força execução via Docker mesmo que locust esteja instalado
#   --help            Mostra esta ajuda
#
# Exemplos:
#   ./scripts/run-locust-load-test.sh
#   ./scripts/run-locust-load-test.sh --users 50 --run-time 5m
#   ./scripts/run-locust-load-test.sh --url https://taxi.example.com --web-ui

set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd "$SCRIPT_DIR/.." && pwd)"
LOCUST_FILE="$REPO_ROOT/load-tests/locustfile.py"
REQUIREMENTS="$REPO_ROOT/load-tests/requirements.txt"

BASE_URL="https://taxi.example.com"
USERS=20
SPAWN_RATE=5
RUN_TIME="2m"
WEB_UI=false
FORCE_DOCKER=false

usage() {
  sed -n '/^# Uso:/,/^[^#]/p' "${BASH_SOURCE[0]}" | sed 's/^# \?//'
  exit 0
}

log() { printf '[%s] %s\n' "$(date '+%H:%M:%S')" "$*"; }
fail() { printf '[%s] ERRO: %s\n' "$(date '+%H:%M:%S')" "$*" >&2; exit 1; }

while [[ $# -gt 0 ]]; do
  case "$1" in
    --url)        BASE_URL="$2"; shift 2 ;;
    --users)      USERS="$2"; shift 2 ;;
    --spawn-rate) SPAWN_RATE="$2"; shift 2 ;;
    --run-time)   RUN_TIME="$2"; shift 2 ;;
    --web-ui)     WEB_UI=true; shift ;;
    --docker)     FORCE_DOCKER=true; shift ;;
    --help|-h)    usage ;;
    *) fail "Opção desconhecida: $1. Usa --help para ver as opções." ;;
  esac
done

[[ -f "$LOCUST_FILE" ]] || fail "Ficheiro Locust não encontrado: $LOCUST_FILE"

run_local() {
  log "A correr Locust localmente contra $BASE_URL..."
  log "  Utilizadores : $USERS"
  log "  Spawn rate   : $SPAWN_RATE/s"
  log "  Duração      : $RUN_TIME"

  export LOCUST_VERIFY_TLS=false

  if [[ "$WEB_UI" == "true" ]]; then
    log "Interface web: http://localhost:8089"
    log "(Ctrl+C para terminar)"
    locust -f "$LOCUST_FILE" --host "$BASE_URL" \
      --web-host 127.0.0.1 --web-port 8089
  else
    locust -f "$LOCUST_FILE" --host "$BASE_URL" \
      --headless \
      --users "$USERS" \
      --spawn-rate "$SPAWN_RATE" \
      --run-time "$RUN_TIME" \
      --only-summary
  fi
}

run_docker() {
  command -v docker >/dev/null 2>&1 || fail "Docker não encontrado. Instala Docker ou Locust (pip install locust)."
  log "A correr Locust via Docker contra $BASE_URL..."

  local args=(
    run --rm
    -e LOCUST_VERIFY_TLS=false
    -v "$REPO_ROOT/load-tests:/mnt/locust:ro"
  )

  if [[ "$WEB_UI" == "true" ]]; then
    args+=(-p "127.0.0.1:8089:8089")
    log "Interface web: http://localhost:8089"
    log "(Ctrl+C para terminar)"
    docker "${args[@]}" locustio/locust:latest \
      -f /mnt/locust/locustfile.py --host "$BASE_URL" \
      --web-host 0.0.0.0 --web-port 8089
  else
    docker "${args[@]}" locustio/locust:latest \
      -f /mnt/locust/locustfile.py --host "$BASE_URL" \
      --headless \
      --users "$USERS" \
      --spawn-rate "$SPAWN_RATE" \
      --run-time "$RUN_TIME" \
      --only-summary
  fi
}

# Escolher runner
if [[ "$FORCE_DOCKER" == "true" ]]; then
  run_docker
elif command -v locust >/dev/null 2>&1; then
  run_local
elif command -v docker >/dev/null 2>&1; then
  log "Locust não encontrado. A usar Docker como alternativa..."
  log "(Para instalar Locust: pip install -r $REQUIREMENTS)"
  run_docker
else
  fail "Nem Locust nem Docker encontrados.
  Opção A (recomendado): pip install -r load-tests/requirements.txt
  Opção B:               instala Docker"
fi
