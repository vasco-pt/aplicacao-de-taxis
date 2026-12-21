#!/usr/bin/env bash
set -euo pipefail

LOG_FILE="/var/log/ptir-startup.log"
APP_DIR="/opt/ptir-taxi-system"
NEW_DIR="${APP_DIR}.new"
ARCHIVE_PATH="/tmp/ptir-taxi-system.tar.gz"
METADATA_ROOT="http://metadata.google.internal/computeMetadata/v1"

mkdir -p "$(dirname "$LOG_FILE")"
exec > >(tee -a "$LOG_FILE") 2>&1

log() {
  printf '[ptir-startup] %s\n' "$*"
}

metadata() {
  local path="$1"
  curl -fsS -H "Metadata-Flavor: Google" "${METADATA_ROOT}/${path}" 2>/dev/null || true
}

instance_attribute() {
  metadata "instance/attributes/$1"
}

require_value() {
  local name="$1"
  local value="$2"

  if [[ -z "$value" ]]; then
    printf 'Metadata obrigatoria em falta: %s\n' "$name" >&2
    exit 1
  fi
}

ensure_packages() {
  if command -v docker >/dev/null 2>&1 &&
     docker compose version >/dev/null 2>&1 &&
     command -v curl >/dev/null 2>&1 &&
     command -v openssl >/dev/null 2>&1; then
    return
  fi

  if ! command -v apt-get >/dev/null 2>&1; then
    printf 'A imagem base tem de incluir docker compose, curl e openssl, ou usar uma distro com apt-get.\n' >&2
    exit 1
  fi

  log "A instalar dependencias base em falta..."
  export DEBIAN_FRONTEND=noninteractive
  apt-get update
  apt-get install -y software-properties-common || true
  add-apt-repository -y universe || true
  apt-get update
  apt-get install -y curl tar openssl docker.io

  if ! docker compose version >/dev/null 2>&1; then
    apt-get install -y docker-compose-plugin ||
      install_docker_compose_plugin
  fi
}

install_docker_compose_plugin() {
  local arch compose_path compose_version

  case "$(uname -m)" in
    x86_64|amd64)
      arch="x86_64"
      ;;
    aarch64|arm64)
      arch="aarch64"
      ;;
    *)
      printf 'Arquitetura nao suportada para Docker Compose: %s\n' "$(uname -m)" >&2
      exit 1
      ;;
  esac

  compose_version="${DOCKER_COMPOSE_VERSION:-v2.27.1}"
  compose_path="/usr/local/lib/docker/cli-plugins/docker-compose"

  log "A instalar Docker Compose ${compose_version}..."
  mkdir -p "$(dirname "$compose_path")"
  curl -fsSL \
    "https://github.com/docker/compose/releases/download/${compose_version}/docker-compose-linux-${arch}" \
    -o "$compose_path"
  chmod +x "$compose_path"
  ln -sf "$compose_path" /usr/local/bin/docker-compose
}

ensure_docker_running() {
  if command -v systemctl >/dev/null 2>&1; then
    systemctl enable docker || true
    systemctl start docker || true
  else
    service docker start || true
  fi

  docker info >/dev/null
}

storage_token() {
  metadata "instance/service-accounts/default/token" |
    sed -n 's/.*"access_token"[[:space:]]*:[[:space:]]*"\([^"]*\)".*/\1/p'
}

download_artifact() {
  local bucket="$1"
  local object="$2"
  local token

  require_value "ptir-artifact-bucket" "$bucket"
  require_value "ptir-artifact-object" "$object"

  token="$(storage_token)"
  require_value "service account token" "$token"

  log "A descarregar artefacto gs://${bucket}/${object}..."
  curl -fL \
    -H "Authorization: Bearer ${token}" \
    "https://storage.googleapis.com/storage/v1/b/${bucket}/o/${object}?alt=media" \
    -o "$ARCHIVE_PATH"
}

unpack_artifact() {
  rm -rf "$NEW_DIR"
  mkdir -p "$NEW_DIR"
  tar -xzf "$ARCHIVE_PATH" -C "$NEW_DIR"
  rm -rf "$APP_DIR"
  mv "$NEW_DIR" "$APP_DIR"
}

ensure_tls_cert() {
  local cert_dir="${APP_DIR}/lb/nginx/certs"
  local cert_path="${cert_dir}/fullchain.pem"
  local key_path="${cert_dir}/privkey.pem"
  local common_name="${1:-localhost}"
  local san="DNS:localhost,IP:127.0.0.1"

  mkdir -p "$cert_dir"

  if [[ -s "$cert_path" && -s "$key_path" ]]; then
    return
  fi

  if [[ "$common_name" != "localhost" ]]; then
    san="DNS:${common_name},${san}"
  fi

  log "A gerar certificado TLS self-signed para o Nginx..."
  openssl req -x509 -nodes -newkey rsa:2048 -days 365 \
    -keyout "$key_path" \
    -out "$cert_path" \
    -subj "/CN=${common_name}" \
    -addext "subjectAltName=${san}" >/dev/null 2>&1
}

write_backend_pool() {
  local targets="$1"
  local pool_path="${APP_DIR}/lb/nginx/backend_pool.static.conf"
  local docker_pool_path="${APP_DIR}/lb/nginx/backend_pool.docker.conf"
  local target

  if [[ -z "$targets" ]]; then
    return
  fi

  log "A configurar pool Nginx para backends remotos: ${targets}"
  {
    printf '# Gerado automaticamente por scripts/setup/gcloud-startup.sh.\n'
    IFS=';' read -ra target_list <<< "$targets"
    for target in "${target_list[@]}"; do
      target="${target//[[:space:]]/}"
      [[ -n "$target" ]] || continue
      printf 'server %s max_fails=1 fail_timeout=5s;\n' "$target"
    done
  } > "$pool_path"
  cp "$pool_path" "$docker_pool_path"
}

compose() {
  if docker compose version >/dev/null 2>&1; then
    docker compose -p "$COMPOSE_PROJECT" "$@"
  else
    docker-compose -p "$COMPOSE_PROJECT" "$@"
  fi
}

remove_containers_matching() {
  local name ids

  for name in "$@"; do
    ids="$(docker ps -aq --filter "name=${name}" 2>/dev/null || true)"
    if [[ -n "$ids" ]]; then
      log "A remover containers antigos que correspondem a '${name}'..."
      # shellcheck disable=SC2086
      docker rm -f $ids >/dev/null 2>&1 || true
    fi
  done
}

private_ip() {
  metadata "instance/network-interfaces/0/ip"
}

build_mongodb_uri() {
  local explicit_uri="$1"
  local hosts="$2"

  if [[ -n "$explicit_uri" ]]; then
    printf '%s\n' "$explicit_uri"
    return
  fi

  if [[ -n "$hosts" ]]; then
    printf 'mongodb://%s/taxi_system?replicaSet=rs0&readPreference=primaryPreferred&serverSelectionTimeoutMS=5000\n' "${hosts//;/,}"
    return
  fi

  printf 'mongodb://mongo-primary:27017,mongo-backup:27017/taxi_system?replicaSet=rs0&readPreference=primaryPreferred&serverSelectionTimeoutMS=5000\n'
}

start_database_role() {
  local ip="$1"

  export MONGO_BIND_IP="${MONGO_BIND_IP:-$ip}"
  export MONGO_REPLICA_HOST="${MONGO_REPLICA_HOST:-$ip}"

  log "A arrancar VM de base de dados em ${MONGO_BIND_IP}..."
  remove_containers_matching mongo-primary mongo-backup mongo-arbiter mongo-init
  compose \
    -f docker-compose.vm-networks.yml \
    -f docker-compose.database.yml \
    -f docker-compose.database-vm.yml \
    up -d --build
}

start_app_role() {
  local ip="$1"
  local mongodb_uri="$2"

  export BACKEND_BIND_IP="${BACKEND_BIND_IP:-$ip}"
  export BACKEND_1_HOST_PORT="${BACKEND_1_HOST_PORT:-5001}"
  export BACKEND_2_HOST_PORT="${BACKEND_2_HOST_PORT:-5002}"
  export BACKEND_1_INSTANCE_ID="${BACKEND_1_INSTANCE_ID:-$(hostname)-backend-1}"
  export BACKEND_2_INSTANCE_ID="${BACKEND_2_INSTANCE_ID:-$(hostname)-backend-2}"
  export MONGODB_URI="$mongodb_uri"
  export JWT_SECRET="${JWT_SECRET:-dev-secret-change-in-production}"
  export SALT_ROUNDS="${SALT_ROUNDS:-10}"
  export TOKEN_EXPIRATION="${TOKEN_EXPIRATION:-24h}"

  log "A arrancar VM aplicacional em ${BACKEND_BIND_IP}..."
  remove_containers_matching backend-1 backend-2 seed
  compose \
    -f docker-compose.vm-networks.yml \
    -f docker-compose.backends.yml \
    -f docker-compose.backend-vm.yml \
    up -d --build backend-1 backend-2
}

start_lb_role() {
  local backend_targets="$1"
  local common_name="$2"

  require_value "ptir-backend-targets" "$backend_targets"
  ensure_tls_cert "$common_name"
  write_backend_pool "$backend_targets"

  export LB1_BIND_IP="${LB1_BIND_IP:-0.0.0.0}"
  export LB1_HTTP_PORT="${LB1_HTTP_PORT:-80}"
  export LB1_HTTPS_PORT="${LB1_HTTPS_PORT:-443}"
  export NGINX_SERVER_NAME="${common_name:-localhost} localhost"
  export HTTPS_REDIRECT_PORT_SUFFIX="${HTTPS_REDIRECT_PORT_SUFFIX:-}"

  log "A arrancar VM de load balancer em ${LB1_BIND_IP}:${LB1_HTTP_PORT}/${LB1_HTTPS_PORT}..."
  remove_containers_matching lb-1
  compose \
    -f docker-compose.vm-networks.yml \
    -f docker-compose.load-balancers.yml \
    -f docker-compose.nginx-vm.yml \
    up -d --build lb-1
}

start_all_local_role() {
  export LB1_BIND_IP="${LB1_BIND_IP:-0.0.0.0}"
  ensure_tls_cert "${PUBLIC_DNS:-localhost}"
  export NGINX_SERVER_NAME="${PUBLIC_DNS:-taxi.test localhost}"
  export HTTPS_REDIRECT_PORT_SUFFIX="${HTTPS_REDIRECT_PORT_SUFFIX:-}"

  log "A arrancar todos os servicos numa unica VM..."
  remove_containers_matching lb-1 lb-2 backend-1 backend-2 seed mongo-primary mongo-backup mongo-arbiter mongo-init
  compose \
    -f docker-compose.networks.yml \
    -f docker-compose.database.yml \
    -f docker-compose.backends.yml \
    -f docker-compose.load-balancers.yml \
    up -d --build
}

ensure_ssh_host_keys() {
  if ls /etc/ssh/ssh_host_*_key >/dev/null 2>&1; then
    return
  fi

  log "SSH host keys em falta — a gerar..."
  ssh-keygen -A >/dev/null 2>&1 || true
  if command -v systemctl >/dev/null 2>&1; then
    systemctl restart ssh 2>/dev/null || true
  fi
  log "SSH host keys geradas."
}

main() {
  local role artifact_bucket artifact_object ip mongodb_hosts mongodb_uri backend_targets public_dns

  log "Inicio do bootstrap PTIR."
  ensure_ssh_host_keys

  role="$(instance_attribute ptir-role)"

  if [[ "$role" == "bastion" ]]; then
    log "Papel bastion detetado; sem servicos aplicacionais para arrancar."
    log "Bootstrap PTIR concluido."
    exit 0
  fi

  ensure_packages
  ensure_docker_running

  artifact_bucket="$(instance_attribute ptir-artifact-bucket)"
  artifact_object="$(instance_attribute ptir-artifact-object)"
  COMPOSE_PROJECT="$(instance_attribute ptir-compose-project)"
  MONGO_BIND_IP="$(instance_attribute ptir-mongo-bind-ip)"
  MONGO_REPLICA_HOST="$(instance_attribute ptir-mongo-replica-host)"
  BACKEND_BIND_IP="$(instance_attribute ptir-backend-bind-ip)"
  LB1_BIND_IP="$(instance_attribute ptir-lb-bind-ip)"
  JWT_SECRET="$(instance_attribute ptir-jwt-secret)"
  TOKEN_EXPIRATION="$(instance_attribute ptir-token-expiration)"
  SALT_ROUNDS="$(instance_attribute ptir-salt-rounds)"
  mongodb_hosts="$(instance_attribute ptir-mongodb-hosts)"
  mongodb_uri="$(instance_attribute ptir-mongodb-uri)"
  backend_targets="$(instance_attribute ptir-backend-targets)"
  public_dns="$(instance_attribute ptir-public-dns)"
  PUBLIC_DNS="$public_dns"

  COMPOSE_PROJECT="${COMPOSE_PROJECT:-ptir}"
  ip="$(private_ip)"
  require_value "ptir-role" "$role"
  require_value "private IP" "$ip"

  download_artifact "$artifact_bucket" "$artifact_object"
  unpack_artifact
  cd "$APP_DIR"

  case "$role" in
    db)
      start_database_role "$ip"
      ;;
    app)
      start_app_role "$ip" "$(build_mongodb_uri "$mongodb_uri" "$mongodb_hosts")"
      ;;
    lb)
      start_lb_role "$backend_targets" "${public_dns:-localhost}"
      ;;
    all)
      start_all_local_role
      ;;
    *)
      printf 'Papel PTIR desconhecido: %s\n' "$role" >&2
      exit 1
      ;;
  esac

  log "Bootstrap PTIR concluido."
}

main "$@"
