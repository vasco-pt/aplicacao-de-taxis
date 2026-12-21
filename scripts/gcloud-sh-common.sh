#!/usr/bin/env bash
# Helpers para os wrappers Bash v2 da automacao GCloud.
set -euo pipefail

repo_root() {
  local script_dir
  script_dir="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
  cd "$script_dir/.." && pwd
}

find_powershell() {
  if command -v pwsh >/dev/null 2>&1; then
    command -v pwsh
    return
  fi
  if command -v powershell >/dev/null 2>&1; then
    command -v powershell
    return
  fi
  if command -v powershell.exe >/dev/null 2>&1; then
    command -v powershell.exe
    return
  fi
  printf 'Erro: PowerShell nao encontrado. Instala PowerShell ou usa Google Cloud SDK Shell no Windows.\n' >&2
  exit 1
}

run_ps_script() {
  local script_path="$1"
  shift

  local ps
  ps="$(find_powershell)"
  "$ps" -NoProfile -ExecutionPolicy Bypass -File "$script_path" "$@"
}

default_project() {
  printf '%s\n' "${PROJECT_ID:-o-teu-projeto-gcp}"
}

default_zone() {
  printf '%s\n' "${ZONE:-europe-west2-b}"
}
