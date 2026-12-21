param(
  [switch]$Build,
  [switch]$NoDetach
)

$ErrorActionPreference = 'Stop'

$componentRoot = Split-Path -Parent $PSScriptRoot
$composeFile = Join-Path $componentRoot 'docker-compose.yml'
$certScript = Join-Path $PSScriptRoot 'generate-local-tls-cert.ps1'
$fullchain = Join-Path $componentRoot 'nginx\certs\fullchain.pem'
$privkey = Join-Path $componentRoot 'nginx\certs\privkey.pem'

if (-not (Test-Path $composeFile)) {
  throw "Compose nao encontrado: $composeFile"
}

if (-not (Test-Path $fullchain) -or -not (Test-Path $privkey)) {
  & $certScript
}

$arguments = @('compose', '-f', $composeFile, 'up')
if ($Build) {
  $arguments += '--build'
}
if (-not $NoDetach) {
  $arguments += '-d'
}

Push-Location $componentRoot
try {
  & docker @arguments
  if ($LASTEXITCODE -ne 0) {
    throw "docker compose terminou com codigo $LASTEXITCODE."
  }
}
finally {
  Pop-Location
}
