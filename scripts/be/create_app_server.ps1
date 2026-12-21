param(
  [string]$BackendName = ''
)

Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'

function Get-GitBash {
  $candidates = @(
    'C:\Program Files\Git\bin\bash.exe',
    'C:\Program Files\Git\usr\bin\bash.exe',
    'C:\Program Files (x86)\Git\bin\bash.exe'
  )

  foreach ($candidate in $candidates) {
    if (Test-Path $candidate) {
      return $candidate
    }
  }

  $bash = Get-Command bash -ErrorAction SilentlyContinue
  if ($bash) {
    return $bash.Source
  }

  throw 'Nao foi encontrado bash. Instala Git for Windows ou executa o script .sh num ambiente Linux/WSL valido.'
}

function Normalize-DynamicBackendConfig {
  param([Parameter(Mandatory = $true)][string]$ProjectRoot)

  $configPath = Join-Path $ProjectRoot 'lb\nginx\backend_pool.dynamic.conf'
  if (-not (Test-Path $configPath)) {
    return
  }

  $lines = [System.IO.File]::ReadAllLines($configPath)
  $utf8NoBom = New-Object System.Text.UTF8Encoding($false)
  [System.IO.File]::WriteAllText($configPath, (($lines -join "`r`n") + "`r`n"), $utf8NoBom)
}

$projectRoot = (Resolve-Path (Join-Path $PSScriptRoot '..\..')).Path
$bashPath = Get-GitBash
$arguments = @('./scripts/be/create_app_server.sh')

if (-not [string]::IsNullOrWhiteSpace($BackendName)) {
  $arguments += $BackendName
}

Push-Location $projectRoot
try {
  & $bashPath @arguments
  if ($LASTEXITCODE -ne 0) {
    throw "create_app_server.sh terminou com codigo $LASTEXITCODE."
  }

  Normalize-DynamicBackendConfig -ProjectRoot $projectRoot
}
finally {
  Pop-Location
}
