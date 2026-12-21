param(
  [string]$BaseUrl = 'https://localhost',
  [string[]]$BackendsToStop = @(),
  [int]$RequestCount = 10,
  [int]$MaxSecondsPerRequest = 6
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

function Wait-ContainerHealthy {
  param([Parameter(Mandatory = $true)][string]$Name)

  for ($i = 1; $i -le 30; $i++) {
    $status = (& docker inspect --format '{{if .State.Health}}{{.State.Health.Status}}{{else}}{{.State.Status}}{{end}}' $Name 2>$null | Out-String).Trim()
    if ($LASTEXITCODE -eq 0 -and ($status -eq 'healthy' -or $status -eq 'running')) {
      return
    }
    Start-Sleep -Seconds 2
  }

  throw "O container '$Name' nao ficou healthy/running a tempo."
}

function Invoke-Curl {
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

$BaseUrl = $BaseUrl.TrimEnd('/')
$runningBackends = @(Get-RunningBackends)

if ($runningBackends.Count -lt 2) {
  throw "TST.05 precisa de pelo menos 2 backends ativos para manter um servidor disponivel durante o teste."
}

if ($BackendsToStop.Count -eq 0) {
  if ($runningBackends.Count -ge 3) {
    $BackendsToStop = @($runningBackends | Select-Object -First ($runningBackends.Count - 1))
  }
  else {
    $BackendsToStop = @($runningBackends | Select-Object -First 1)
  }
}

$BackendsToStop = @($BackendsToStop | Select-Object -Unique)
$remainingBackends = @($runningBackends | Where-Object { $BackendsToStop -notcontains $_ })

if ($remainingBackends.Count -lt 1) {
  throw "O teste deixaria zero backends ativos. Mantem pelo menos um backend fora de -BackendsToStop."
}

foreach ($backend in $BackendsToStop) {
  if ($runningBackends -notcontains $backend) {
    throw "O backend '$backend' nao esta running antes do teste."
  }
}

$stoppedBackends = @()

try {
  Write-Host "[TST.05] Backends ativos antes do teste: $($runningBackends -join ', ')"
  Write-Host "[TST.05] A desligar: $($BackendsToStop -join ', ')"

  foreach ($backend in $BackendsToStop) {
    $output = & docker stop $backend 2>&1
    if ($LASTEXITCODE -ne 0) {
      throw "Falha ao parar '$backend'.`n$($output -join [Environment]::NewLine)"
    }
    $stoppedBackends += $backend
  }

  $nginxHealth = Invoke-Curl -Path '/nginx-health' -TimeoutSeconds $MaxSecondsPerRequest
  if ($nginxHealth -notmatch 'nginx ok') {
    throw "Nginx nao respondeu corretamente em /nginx-health: $nginxHealth"
  }

  $counts = @{}
  for ($i = 1; $i -le $RequestCount; $i++) {
    $startedAt = Get-Date
    $raw = Invoke-Curl -Path '/api/health' -TimeoutSeconds $MaxSecondsPerRequest
    $elapsed = (Get-Date) - $startedAt
    $response = $raw | ConvertFrom-Json

    if ($elapsed.TotalSeconds -gt $MaxSecondsPerRequest) {
      throw "Pedido $i ficou bloqueado durante $([math]::Round($elapsed.TotalSeconds, 2))s."
    }

    if ((Get-ResponseField -Response $response -Name 'status') -ne 'ok') {
      throw "Pedido $i nao devolveu status ok."
    }

    $instance = Get-ResponseInstance -Response $response

    if (-not $counts.ContainsKey($instance)) {
      $counts[$instance] = 0
    }
    $counts[$instance] += 1
  }

  Write-Host "[TST.05] Nginx continuou a responder sem bloquear."
  $counts.GetEnumerator() | Sort-Object Name | Format-Table -AutoSize
}
finally {
  foreach ($backend in $stoppedBackends) {
    Write-Host "[TST.05] A repor $backend..."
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
}

Write-Host '[TST.05] Validado com sucesso.'
