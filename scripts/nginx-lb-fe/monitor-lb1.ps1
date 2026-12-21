param(
  [int]$FailThreshold = 3,
  [int]$CheckIntervalSeconds = 5
)

$ErrorActionPreference = 'Stop'

$projectRoot = (Resolve-Path (Join-Path $PSScriptRoot '..\..')).Path
$promoteScript = Join-Path $PSScriptRoot 'promote-lb2.ps1'

if (-not (Test-Path $promoteScript)) {
  throw "Script de promocao nao encontrado: $promoteScript"
}

function Get-Lb1Status {
  $state = docker inspect lb-1 --format "{{.State.Status}}" 2>$null

  if ($LASTEXITCODE -ne 0) {
    return 'missing'
  }

  $health = docker inspect lb-1 --format "{{if .State.Health}}{{.State.Health.Status}}{{else}}none{{end}}" 2>$null
  if ($LASTEXITCODE -ne 0) {
    return $state
  }

  if ($state -ne 'running') {
    return $state
  }

  if ($health -eq 'healthy' -or $health -eq 'none') {
    return 'healthy'
  }

  return $health
}

Push-Location $projectRoot
try {
  $failCount = 0
  $failoverActive = $false

  Write-Host 'Monitor de lb-1 iniciado.'
  Write-Host "Threshold de falhas: $FailThreshold"
  Write-Host "Intervalo: ${CheckIntervalSeconds}s"
  Write-Host 'Ctrl+C para parar.'

  while ($true) {
    $status = Get-Lb1Status

    if ($status -eq 'healthy') {
      if (-not $failoverActive) {
        $failCount = 0
      }
    } else {
      $failCount++
      Write-Host "lb-1 sem saude: $status ($failCount/$FailThreshold)"

      if ($failCount -ge $FailThreshold -and -not $failoverActive) {
        Write-Host 'Threshold atingido. A promover lb-2...'
        & $promoteScript
        $failoverActive = $true
      }
    }

    Start-Sleep -Seconds $CheckIntervalSeconds
  }
}
finally {
  Pop-Location
}
