[CmdletBinding()]
param(
  [string]$BaseUrl = 'https://localhost',
  [string[]]$BackendsToStop = @(),
  [int]$MinimumBackends = 3,
  [int]$RequestCount = 8,
  [int]$MaxSecondsPerRequest = 6,
  [switch]$AutoCreateMissingBackends,
  [switch]$KeepCreatedBackends
)

Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'

function Require-Command {
  param([Parameter(Mandatory = $true)][string]$Name)

  if (-not (Get-Command $Name -ErrorAction SilentlyContinue)) {
    throw "Comando '$Name' nao encontrado."
  }
}

function Get-RunningBackends {
  $names = @(& docker ps --format '{{.Names}}' 2>&1)
  if ($LASTEXITCODE -ne 0) {
    throw "Nao foi possivel listar containers Docker.`n$($names -join [Environment]::NewLine)"
  }

  return @(
    $names |
      Where-Object { $_ -match '^backend-[0-9]+$' } |
      Sort-Object { [int]($_ -replace '^backend-', '') }
  )
}

function Get-AllBackends {
  $names = @(& docker ps -a --format '{{.Names}}' 2>&1)
  if ($LASTEXITCODE -ne 0) {
    throw "Nao foi possivel listar containers Docker.`n$($names -join [Environment]::NewLine)"
  }

  return @(
    $names |
      Where-Object { $_ -match '^backend-[0-9]+$' } |
      Sort-Object { [int]($_ -replace '^backend-', '') }
  )
}

function Get-NextBackendName {
  $maxNumber = 2

  foreach ($backend in @(Get-AllBackends)) {
    if ($backend -match '^backend-([0-9]+)$') {
      $number = [int]$Matches[1]
      if ($number -gt $maxNumber) {
        $maxNumber = $number
      }
    }
  }

  return "backend-$($maxNumber + 1)"
}

function Assert-ContainerExists {
  param([Parameter(Mandatory = $true)][string]$Name)

  $null = & docker inspect $Name 2>&1
  if ($LASTEXITCODE -ne 0) {
    throw "O container '$Name' nao existe."
  }
}

function Wait-ContainerHealthy {
  param(
    [Parameter(Mandatory = $true)][string]$Name,
    [int]$Attempts = 30
  )

  for ($i = 1; $i -le $Attempts; $i++) {
    $status = (& docker inspect --format '{{if .State.Health}}{{.State.Health.Status}}{{else}}{{.State.Status}}{{end}}' $Name 2>$null | Out-String).Trim()
    if ($LASTEXITCODE -eq 0 -and ($status -eq 'healthy' -or $status -eq 'running')) {
      return
    }

    Start-Sleep -Seconds 2
  }

  throw "O container '$Name' nao ficou healthy/running a tempo."
}

function Invoke-ProjectScript {
  param(
    [Parameter(Mandatory = $true)][string]$Name,
    [hashtable]$Arguments = @{}
  )

  $path = Join-Path $PSScriptRoot $Name
  if (-not (Test-Path $path)) {
    throw "Script nao encontrado: $path"
  }

  & $path @Arguments
}

function New-TemporaryBackend {
  param([Parameter(Mandatory = $true)][string]$Name)

  Write-Host "[DIST.03] A criar backend temporario: $Name"
  Invoke-ProjectScript -Name 'create_app_server.ps1' -Arguments @{ BackendName = $Name }
  Wait-ContainerHealthy -Name $Name
}

function Remove-TemporaryBackend {
  param([Parameter(Mandatory = $true)][string]$Name)

  $null = & docker inspect $Name 2>&1
  if ($LASTEXITCODE -ne 0) {
    return
  }

  Write-Host "[DIST.03] A remover backend temporario: $Name"
  Invoke-ProjectScript -Name 'kill_app_server.ps1' -Arguments @{ BackendName = $Name }
}

function Invoke-CurlJson {
  param(
    [Parameter(Mandatory = $true)][string]$Path,
    [int]$TimeoutSeconds = 6
  )

  $uri = "$($BaseUrl.TrimEnd('/'))$Path"
  $arguments = @('-sS', '--max-time', [string]$TimeoutSeconds)
  if ($uri.StartsWith('https://')) {
    $arguments += '-k'
  }
  $arguments += $uri

  $output = & curl.exe @arguments 2>&1
  if ($LASTEXITCODE -ne 0) {
    throw "Pedido falhou: $uri`n$($output -join [Environment]::NewLine)"
  }

  try {
    return (($output | Out-String).Trim() | ConvertFrom-Json)
  }
  catch {
    throw "Resposta nao era JSON valido em $uri.`n$($output -join [Environment]::NewLine)"
  }
}

function Invoke-CurlText {
  param(
    [Parameter(Mandatory = $true)][string]$Path,
    [int]$TimeoutSeconds = 6
  )

  $uri = "$($BaseUrl.TrimEnd('/'))$Path"
  $arguments = @('-sS', '--max-time', [string]$TimeoutSeconds)
  if ($uri.StartsWith('https://')) {
    $arguments += '-k'
  }
  $arguments += $uri

  $output = & curl.exe @arguments 2>&1
  if ($LASTEXITCODE -ne 0) {
    throw "Pedido falhou: $uri`n$($output -join [Environment]::NewLine)"
  }

  return (($output | Out-String).Trim())
}

function Get-ResponseField {
  param(
    [Parameter(Mandatory = $true)][object]$Response,
    [Parameter(Mandatory = $true)][string]$Name
  )

  if ($Response.PSObject.Properties.Name -contains $Name) {
    return [string]$Response.$Name
  }

  return ''
}

function Get-ResponseInstance {
  param([Parameter(Mandatory = $true)][object]$Response)

  $instance = Get-ResponseField -Response $Response -Name 'instance'
  if (-not [string]::IsNullOrWhiteSpace($instance)) {
    return $instance
  }

  $hostname = Get-ResponseField -Response $Response -Name 'hostname'
  if (-not [string]::IsNullOrWhiteSpace($hostname)) {
    return $hostname
  }

  return 'unknown'
}

Require-Command docker
Require-Command curl.exe

if ($MinimumBackends -lt 3) {
  throw 'DIST.03 precisa de -MinimumBackends >= 3 para desligar multiplos servidores e manter pelo menos um backend ativo.'
}

$BaseUrl = $BaseUrl.TrimEnd('/')
$createdBackends = @()
$stoppedBackends = @()

try {
  $runningBackends = @(Get-RunningBackends)
  $requiredBackends = [Math]::Max($MinimumBackends, $BackendsToStop.Count + 1)

  while ($runningBackends.Count -lt $requiredBackends) {
    if (-not $AutoCreateMissingBackends) {
      throw "DIST.03 precisa de pelo menos $requiredBackends backends ativos para desligar varios e manter o sistema funcional. Usa -AutoCreateMissingBackends ou cria instancias extra com 'powershell -ExecutionPolicy Bypass -File .\scripts\create_app_server.ps1 -BackendName backend-3'."
    }

    $created = Get-NextBackendName
    $createdBackends += $created
    New-TemporaryBackend -Name $created
    $runningBackends = @(Get-RunningBackends)
  }

  if ($BackendsToStop.Count -eq 0) {
    $BackendsToStop = @($runningBackends | Select-Object -First ($runningBackends.Count - 1))
  }

  $BackendsToStop = @($BackendsToStop | Select-Object -Unique)

  if ($BackendsToStop.Count -lt 2) {
    throw "DIST.03 valida multiplos backends desligados. Indica pelo menos dois em -BackendsToStop ou arranca 3+ backends."
  }

  foreach ($backend in $BackendsToStop) {
    Assert-ContainerExists -Name $backend
    if ($runningBackends -notcontains $backend) {
      throw "O backend '$backend' nao esta running antes do teste."
    }
  }

  $remainingBackends = @($runningBackends | Where-Object { $BackendsToStop -notcontains $_ })
  if ($remainingBackends.Count -lt 1) {
    throw "O teste deixaria zero backends ativos. Mantem pelo menos um backend fora de -BackendsToStop."
  }

  Write-Host "[DIST.03] Backends ativos antes do teste: $($runningBackends -join ', ')"
  Write-Host "[DIST.03] A desligar: $($BackendsToStop -join ', ')"
  Write-Host "[DIST.03] A manter ativo: $($remainingBackends -join ', ')"

  foreach ($backend in $BackendsToStop) {
    $output = & docker stop $backend 2>&1
    if ($LASTEXITCODE -ne 0) {
      throw "Falha ao parar '$backend'.`n$($output -join [Environment]::NewLine)"
    }
    $stoppedBackends += $backend
  }

  $nginxHealth = Invoke-CurlText -Path '/nginx-health' -TimeoutSeconds $MaxSecondsPerRequest
  if ($nginxHealth -notmatch 'nginx ok') {
    throw "Nginx respondeu de forma inesperada em /nginx-health: $nginxHealth"
  }

  $counts = @{}
  for ($i = 1; $i -le $RequestCount; $i++) {
    $startedAt = Get-Date
    $response = Invoke-CurlJson -Path '/api/health' -TimeoutSeconds $MaxSecondsPerRequest
    $elapsed = (Get-Date) - $startedAt

    if ($elapsed.TotalSeconds -gt $MaxSecondsPerRequest) {
      throw "Pedido $i demorou $([math]::Round($elapsed.TotalSeconds, 2))s, acima do limite de ${MaxSecondsPerRequest}s."
    }

    if ((Get-ResponseField -Response $response -Name 'status') -ne 'ok') {
      throw "Pedido $i nao devolveu status ok."
    }

    $instance = Get-ResponseInstance -Response $response

    if ($BackendsToStop -contains $instance) {
      throw "Pedido $i foi servido por um backend que devia estar desligado: $instance."
    }

    if (-not $counts.ContainsKey($instance)) {
      $counts[$instance] = 0
    }
    $counts[$instance] += 1
  }

  Write-Host "[DIST.03] Sistema respondeu com varios backends desligados."
  $counts.GetEnumerator() | Sort-Object Name | Format-Table -AutoSize
}
finally {
  foreach ($backend in $stoppedBackends) {
    Write-Host "[DIST.03] A repor $backend..."
    $output = & docker start $backend 2>&1
    if ($LASTEXITCODE -ne 0) {
      Write-Warning "Falha ao arrancar '$backend'.`n$($output -join [Environment]::NewLine)"
      continue
    }

    try {
      Wait-ContainerHealthy -Name $backend
    }
    catch {
      Write-Warning $_.Exception.Message
    }
  }

  if (-not $KeepCreatedBackends) {
    foreach ($backend in @($createdBackends | Sort-Object -Descending)) {
      try {
        Remove-TemporaryBackend -Name $backend
      }
      catch {
        Write-Warning $_.Exception.Message
      }
    }
  }
  elseif ($createdBackends.Count -gt 0) {
    Write-Host "[DIST.03] Backends temporarios mantidos por parametro -KeepCreatedBackends: $($createdBackends -join ', ')"
  }
}

Write-Host '[DIST.03] Validado com sucesso.'
