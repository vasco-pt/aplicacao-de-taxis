param()

$ErrorActionPreference = 'Stop'

$componentRoot = Split-Path -Parent $PSScriptRoot
$requiredFiles = @(
  'docker-compose.yml',
  'nginx/Dockerfile',
  'nginx/nginx.docker.conf',
  'nginx/backend_pool.static.conf',
  'nginx/backend_pool.dynamic.conf',
  'frontend/html/index.html',
  'frontend/js/index.js',
  'frontend/css/index.css'
)

foreach ($relativePath in $requiredFiles) {
  $fullPath = Join-Path $componentRoot $relativePath
  if (-not (Test-Path $fullPath)) {
    throw "Ficheiro obrigatorio em falta: $relativePath"
  }
}

Push-Location $componentRoot
try {
  docker compose -f docker-compose.yml config --quiet
  if ($LASTEXITCODE -ne 0) {
    throw "docker compose config falhou com codigo $LASTEXITCODE."
  }
}
finally {
  Pop-Location
}

Write-Host 'frontend-nginx validado: ficheiros obrigatorios presentes e compose valido.'
