#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
COMPONENT_ROOT="$(cd "$SCRIPT_DIR/.." && pwd)"

required_files=(
  "docker-compose.yml"
  "nginx/Dockerfile"
  "nginx/nginx.docker.conf"
  "nginx/backend_pool.static.conf"
  "nginx/backend_pool.dynamic.conf"
  "frontend/html/index.html"
  "frontend/js/index.js"
  "frontend/css/index.css"
)

for relative_path in "${required_files[@]}"; do
  if [[ ! -f "$COMPONENT_ROOT/$relative_path" ]]; then
    echo "Ficheiro obrigatorio em falta: $relative_path" >&2
    exit 1
  fi
done

cd "$COMPONENT_ROOT"
docker compose -f docker-compose.yml config --quiet

echo "frontend-nginx validado: ficheiros obrigatorios presentes e compose valido."
