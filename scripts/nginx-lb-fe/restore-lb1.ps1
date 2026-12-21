param()

$ErrorActionPreference = 'Stop'

$projectRoot = (Resolve-Path (Join-Path $PSScriptRoot '..\..')).Path
$composeFiles = @(
  (Join-Path $projectRoot 'docker-compose.networks.yml')
  (Join-Path $projectRoot 'docker-compose.database.yml')
  (Join-Path $projectRoot 'docker-compose.backends.yml')
  (Join-Path $projectRoot 'docker-compose.load-balancers.yml')
)

foreach ($composeFile in $composeFiles) {
  if (-not (Test-Path $composeFile)) {
    throw "Ficheiro Compose nao encontrado: $composeFile"
  }
}

function Invoke-Compose {
  param(
    [Parameter(Mandatory = $true)]
    [string[]]$Arguments
  )

  $dockerArgs = @('compose')
  foreach ($file in $composeFiles) {
    $dockerArgs += @('-f', $file)
  }
  $dockerArgs += $Arguments

  & docker @dockerArgs
  if ($LASTEXITCODE -ne 0) {
    throw "docker compose terminou com codigo $LASTEXITCODE."
  }
}

Push-Location $projectRoot
try {
  Write-Host 'A devolver lb-2 ao modo standby...'
  Invoke-Compose -Arguments @('up', '-d', '--force-recreate', 'lb-2') | Out-Null

  Write-Host 'A arrancar lb-1...'
  Invoke-Compose -Arguments @('up', '-d', '--force-recreate', 'lb-1') | Out-Null

  Write-Host 'Restore concluido.'
  Write-Host '  lb-1 ativo em https://localhost; HTTP redireciona para HTTPS'
  Write-Host '  lb-2 standby em https://127.0.0.1:8443; HTTP redireciona para HTTPS'
}
finally {
  Pop-Location
}
