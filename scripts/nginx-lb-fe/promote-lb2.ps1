param()

$ErrorActionPreference = 'Stop'

$projectRoot = (Resolve-Path (Join-Path $PSScriptRoot '..\..')).Path
$composeFiles = @(
  (Join-Path $projectRoot 'docker-compose.networks.yml')
  (Join-Path $projectRoot 'docker-compose.database.yml')
  (Join-Path $projectRoot 'docker-compose.backends.yml')
  (Join-Path $projectRoot 'docker-compose.load-balancers.yml')
)
$composeFailover = Join-Path $projectRoot 'docker-compose.failover.yml'

foreach ($composeFile in $composeFiles) {
  if (-not (Test-Path $composeFile)) {
    throw "Ficheiro Compose nao encontrado: $composeFile"
  }
}

if (-not (Test-Path $composeFailover)) {
  throw "docker-compose.failover.yml nao encontrado em $projectRoot"
}

function Invoke-Compose {
  param(
    [Parameter(Mandatory = $true)]
    [string[]]$Arguments,
    [string[]]$ExtraFiles = @()
  )

  $dockerArgs = @('compose')
  foreach ($file in ($composeFiles + $ExtraFiles)) {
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
  $lb2Ports = docker inspect lb-2 --format "{{json .NetworkSettings.Ports}}" 2>$null

  if ($LASTEXITCODE -eq 0 -and $lb2Ports -match '"HostPort":"80"' -and $lb2Ports -match '"HostPort":"443"') {
    Write-Host 'lb-2 ja esta promovido para as portas 80 e 443.'
    return
  }

  Write-Host 'A parar lb-1...'
  Invoke-Compose -Arguments @('stop', 'lb-1') | Out-Null

  Write-Host 'A recriar lb-2 com o overlay de failover...'
  Invoke-Compose -ExtraFiles @($composeFailover) -Arguments @('up', '-d', '--force-recreate', 'lb-2') | Out-Null

  Write-Host 'Failover concluido.'
  Write-Host '  lb-2 ativo em https://localhost; HTTP redireciona para HTTPS'
  Write-Host '  lb-1 parado'
}
finally {
  Pop-Location
}
