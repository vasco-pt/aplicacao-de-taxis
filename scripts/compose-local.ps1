param(
  [Parameter(Position = 0)]
  [ValidateSet('up', 'down', 'start', 'stop', 'restart', 'ps', 'config', 'exec', 'logs', 'build', 'pull')]
  [string]$Command = 'up',

  [switch]$Build,
  [switch]$Detach,
  [switch]$Quiet,

  [Parameter(Position = 1, ValueFromRemainingArguments = $true)]
  [string[]]$Args = @()
)

Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'

$projectRoot = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
$composeFiles = @(
  'docker-compose.networks.yml',
  'docker-compose.database.yml',
  'docker-compose.backends.yml',
  'docker-compose.seed.yml',
  'docker-compose.load-balancers.yml'
)

foreach ($file in $composeFiles) {
  $path = Join-Path $projectRoot $file
  if (-not (Test-Path $path)) {
    throw "Ficheiro Compose nao encontrado: $path"
  }
}

$dockerArgs = @('compose')
foreach ($file in $composeFiles) {
  $dockerArgs += @('-f', (Join-Path $projectRoot $file))
}

$composeArgs = @($Command)
if ($Command -eq 'up' -and $Build) {
  $composeArgs += '--build'
}
if ($Command -eq 'up' -and $Detach) {
  $composeArgs += '-d'
}
if ($Command -eq 'config' -and $Quiet) {
  $composeArgs += '--quiet'
}
$composeArgs += $Args

$dockerArgs += $composeArgs

Push-Location $projectRoot
try {
  & docker @dockerArgs
  if ($LASTEXITCODE -ne 0) {
    throw "docker compose terminou com codigo $LASTEXITCODE."
  }
}
finally {
  Pop-Location
}
