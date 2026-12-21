param(
  [int]$FailThreshold = 2,
  [int]$CheckIntervalSeconds = 2,
  [int]$TimeoutSeconds = 60,
  [string]$HealthUrl = 'https://localhost/nginx-health',
  [string]$ApiUrl = 'https://localhost/api/health'
)

Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'

$projectRoot = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
$monitorScript = Join-Path $PSScriptRoot 'monitor-lb1.ps1'
$restoreScript = Join-Path $PSScriptRoot 'restore-lb1.ps1'
$promoteScript = Join-Path $PSScriptRoot 'promote-lb2.ps1'
$tempRoot = Join-Path $env:TEMP 'ptir-lb-failover-test'
$stdoutPath = Join-Path $tempRoot 'monitor.stdout.log'
$stderrPath = Join-Path $tempRoot 'monitor.stderr.log'
$monitorProcess = $null
$composeFiles = @(
  (Join-Path $projectRoot 'docker-compose.networks.yml')
  (Join-Path $projectRoot 'docker-compose.database.yml')
  (Join-Path $projectRoot 'docker-compose.backends.yml')
  (Join-Path $projectRoot 'docker-compose.load-balancers.yml')
)

if (-not (Test-Path $monitorScript)) {
  throw "Script de monitorizacao nao encontrado: $monitorScript"
}

if (-not (Test-Path $restoreScript)) {
  throw "Script de restauro nao encontrado: $restoreScript"
}

if (-not (Test-Path $promoteScript)) {
  throw "Script de promocao nao encontrado: $promoteScript"
}

function Invoke-DockerCompose {
  param(
    [Parameter(Mandatory = $true)]
    [string[]]$Arguments
  )

  $stdoutFile = Join-Path $tempRoot ([guid]::NewGuid().ToString() + '.stdout.log')
  $stderrFile = Join-Path $tempRoot ([guid]::NewGuid().ToString() + '.stderr.log')

  try {
    Push-Location $projectRoot
    try {
      $dockerArguments = @('compose')
      foreach ($file in $composeFiles) {
        $dockerArguments += @('-f', $file)
      }
      $dockerArguments += $Arguments
      $process = Start-Process docker -ArgumentList $dockerArguments -Wait -NoNewWindow -PassThru -RedirectStandardOutput $stdoutFile -RedirectStandardError $stderrFile
    } finally {
      Pop-Location
    }

    $stdout = if (Test-Path $stdoutFile) { Get-Content $stdoutFile } else { @() }
    $stderr = if (Test-Path $stderrFile) { Get-Content $stderrFile } else { @() }

    return [pscustomobject]@{
      Output = @($stdout) + @($stderr)
      ExitCode = $process.ExitCode
    }
  }
  finally {
    Remove-Item $stdoutFile, $stderrFile -ErrorAction SilentlyContinue
  }
}

function Get-ContainerState {
  param(
    [Parameter(Mandatory = $true)]
    [string]$ContainerName
  )

  $status = & docker inspect $ContainerName --format '{{.State.Status}}' 2>$null
  if ($LASTEXITCODE -ne 0) {
    return 'missing'
  }

  return ($status | Out-String).Trim()
}

function Get-Lb1MonitorStatus {
  $state = & docker inspect lb-1 --format '{{.State.Status}}' 2>$null

  if ($LASTEXITCODE -ne 0) {
    return 'missing'
  }

  $state = ($state | Out-String).Trim()
  $health = & docker inspect lb-1 --format '{{if .State.Health}}{{.State.Health.Status}}{{else}}none{{end}}' 2>$null

  if ($LASTEXITCODE -ne 0) {
    return $state
  }

  $health = ($health | Out-String).Trim()

  if ($state -ne 'running') {
    return $state
  }

  if ($health -eq 'healthy' -or $health -eq 'none') {
    return 'healthy'
  }

  return $health
}

function Get-Lb2Ports {
  $ports = & docker inspect lb-2 --format '{{json .NetworkSettings.Ports}}' 2>$null
  if ($LASTEXITCODE -ne 0) {
    throw 'Nao foi possivel inspecionar as portas do lb-2.'
  }

  return ($ports | Out-String).Trim()
}

function Test-Lb2Promoted {
  $ports = Get-Lb2Ports
  return $ports -match '"HostPort":"80"' -and $ports -match '"HostPort":"443"'
}

function Invoke-HttpsProbe {
  param(
    [Parameter(Mandatory = $true)]
    [string]$Url
  )

  $output = & curl.exe -ksS $Url 2>&1
  if ($LASTEXITCODE -ne 0) {
    throw "Falha ao validar $Url. Saida: $($output -join ' ')"
  }

  return ($output | Out-String).Trim()
}

function Stop-MonitorProcess {
  if ($null -ne $monitorProcess -and -not $monitorProcess.HasExited) {
    Stop-Process -Id $monitorProcess.Id -Force
    $monitorProcess.WaitForExit()
  }
}

function Invoke-PowerShellScriptQuietly {
  param(
    [Parameter(Mandatory = $true)]
    [string]$ScriptPath
  )

  $stdoutFile = Join-Path $tempRoot ([guid]::NewGuid().ToString() + '.ps.stdout.log')
  $stderrFile = Join-Path $tempRoot ([guid]::NewGuid().ToString() + '.ps.stderr.log')

  try {
    $process = Start-Process powershell -ArgumentList @(
      '-ExecutionPolicy', 'Bypass',
      '-File', $ScriptPath
    ) -Wait -NoNewWindow -PassThru -RedirectStandardOutput $stdoutFile -RedirectStandardError $stderrFile

    if ($process.ExitCode -ne 0) {
      $output = @()

      if (Test-Path $stdoutFile) {
        $output += Get-Content $stdoutFile
      }

      if (Test-Path $stderrFile) {
        $output += Get-Content $stderrFile
      }

      throw "Falha ao executar $ScriptPath. Saida: $($output -join ' ')"
    }
  }
  finally {
    Remove-Item $stdoutFile, $stderrFile -ErrorAction SilentlyContinue
  }
}

function Get-MonitorLog {
  if (-not (Test-Path $stdoutPath)) {
    return ''
  }

  return (Get-Content $stdoutPath -Raw).Trim()
}

function Wait-ForLb1Healthy {
  param(
    [Parameter(Mandatory = $true)]
    [int]$TimeoutSeconds
  )

  $deadline = (Get-Date).AddSeconds($TimeoutSeconds)

  while ((Get-Date) -lt $deadline) {
    $status = Get-Lb1MonitorStatus

    if ($status -eq 'healthy') {
      return
    }

    Start-Sleep -Seconds 2
  }

  throw "O lb-1 nao ficou healthy ao fim de $TimeoutSeconds segundos."
}

if (-not (Test-Path $tempRoot)) {
  New-Item -ItemType Directory -Path $tempRoot | Out-Null
}

'' | Set-Content $stdoutPath
'' | Set-Content $stderrPath

Write-Host 'A repor o estado nominal antes do teste...'
Invoke-PowerShellScriptQuietly -ScriptPath $restoreScript

try {
  Write-Host 'A validar o estado inicial dos load balancers...'
  Wait-ForLb1Healthy -TimeoutSeconds $TimeoutSeconds
  $lb1Before = Get-ContainerState -ContainerName 'lb-1'
  $lb2BeforePorts = Get-Lb2Ports

  if ($lb1Before -ne 'running') {
    throw "O lb-1 nao esta em execucao antes do teste. Estado atual: $lb1Before"
  }

  if (Test-Lb2Promoted) {
    throw 'O lb-2 ja se encontra promovido antes do teste.'
  }

  $healthBefore = Invoke-HttpsProbe -Url $HealthUrl
  $apiBefore = Invoke-HttpsProbe -Url $ApiUrl

  Write-Host "Resposta inicial de $HealthUrl : $healthBefore"
  Write-Host "Resposta inicial de $ApiUrl : $apiBefore"
  Write-Host "Portas iniciais do lb-2: $lb2BeforePorts"

  Write-Host 'A iniciar o monitor automatico do lb-1...'
  $monitorProcess = Start-Process powershell -ArgumentList @(
    '-ExecutionPolicy', 'Bypass',
    '-File', $monitorScript,
    '-FailThreshold', $FailThreshold,
    '-CheckIntervalSeconds', $CheckIntervalSeconds
  ) -RedirectStandardOutput $stdoutPath -RedirectStandardError $stderrPath -PassThru -WindowStyle Hidden

  Start-Sleep -Seconds $CheckIntervalSeconds

  Write-Host 'A simular falha do load balancer principal (lb-1)...'
  $stopResult = Invoke-DockerCompose -Arguments @('stop', 'lb-1')
  if ($stopResult.ExitCode -ne 0) {
    throw "Falha ao parar lb-1. Saida: $($stopResult.Output -join ' ')"
  }

  $deadline = (Get-Date).AddSeconds($TimeoutSeconds)
  $promoted = $false

  Write-Host 'A aguardar promocao do lb-2 para as portas 80/443...'
  while ((Get-Date) -lt $deadline) {
    Start-Sleep -Seconds 2

    if (Test-Lb2Promoted) {
      $promoted = $true
      break
    }
  }

  if (-not $promoted) {
    throw "Failover do load balancer nao observado ao fim de $TimeoutSeconds segundos."
  }

  $healthAfter = Invoke-HttpsProbe -Url $HealthUrl
  $apiAfter = Invoke-HttpsProbe -Url $ApiUrl
  $lb1After = Get-ContainerState -ContainerName 'lb-1'
  $lb2AfterPorts = Get-Lb2Ports
  $monitorLog = Get-MonitorLog

  Write-Host "Estado do lb-1 apos a falha: $lb1After"
  Write-Host "Resposta apos failover de $HealthUrl : $healthAfter"
  Write-Host "Resposta apos failover de $ApiUrl : $apiAfter"
  Write-Host "Portas apos failover do lb-2: $lb2AfterPorts"

  if ($monitorLog) {
    Write-Host ''
    Write-Host 'Excerto do monitor de falha:'
    Write-Host $monitorLog
  }

  Write-Host ''
  Write-Host 'US-00 TST.01 validada com sucesso.'
}
finally {
  Stop-MonitorProcess

  Write-Host ''
  Write-Host 'A restaurar o estado nominal dos load balancers...'
  Invoke-PowerShellScriptQuietly -ScriptPath $restoreScript
}
