param(
  [switch]$NoBuild,
  [switch]$NoDetach,
  [switch]$ForceSeed,
  [switch]$SkipHealthCheck,
  [switch]$RunDemoValidation,
  [string]$BaseUrl = 'https://localhost',
  [int]$HealthTimeoutSeconds = 120
)

Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'

$projectRoot = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
$certDir = Join-Path $projectRoot 'lb\nginx\certs'
$fullchainPath = Join-Path $certDir 'fullchain.pem'
$privkeyPath = Join-Path $certDir 'privkey.pem'
$baseUrlNormalized = $BaseUrl.TrimEnd('/')

function Write-AutoStep {
  param([string]$Message)
  Write-Host "[US-00 AUTO.02] $Message"
}

function Test-Command {
  param([string]$Name)
  return [bool](Get-Command $Name -ErrorAction SilentlyContinue)
}

function Invoke-CheckedPowerShellScript {
  param(
    [Parameter(Mandatory = $true)]
    [string]$Path,
    [string[]]$ScriptArgs = @()
  )

  & powershell -NoProfile -ExecutionPolicy Bypass -File $Path @ScriptArgs
  if ($LASTEXITCODE -ne 0) {
    throw "Script terminou com codigo ${LASTEXITCODE}: $Path"
  }
}

function Assert-DockerReady {
  if (-not (Test-Command 'docker')) {
    throw "Docker nao encontrado no PATH. Instala/abre o Docker Desktop antes de arrancar os servicos."
  }

  docker info *> $null
  if ($LASTEXITCODE -ne 0) {
    throw "Docker nao esta acessivel. Confirma que o Docker Desktop esta iniciado."
  }

  docker compose version *> $null
  if ($LASTEXITCODE -ne 0) {
    throw "Docker Compose v2 nao esta disponivel."
  }
}

function Ensure-LocalTlsCertificate {
  if ((Test-Path $fullchainPath) -and (Test-Path $privkeyPath)) {
    Write-AutoStep "Certificado TLS local ja existe."
    return
  }

  Write-AutoStep "Certificado TLS local em falta. A gerar certificado self-signed..."
  Invoke-CheckedPowerShellScript -Path (Join-Path $PSScriptRoot 'generate-local-tls-cert.ps1')
}

function Invoke-HealthRequest {
  param([string]$HealthUrl)

  if (Test-Command 'curl.exe') {
    $output = & curl.exe -ksS $HealthUrl 2>$null
    if ($LASTEXITCODE -eq 0 -and -not [string]::IsNullOrWhiteSpace($output)) {
      return ($output | ConvertFrom-Json)
    }
  }

  $params = @{
    Method = 'GET'
    Uri = $HealthUrl
  }

  if ($HealthUrl.StartsWith('https://') -and (Get-Command Invoke-RestMethod).Parameters.ContainsKey('SkipCertificateCheck')) {
    $params.SkipCertificateCheck = $true
  }

  return Invoke-RestMethod @params
}

function Wait-ForServiceHealth {
  $healthUrl = "$baseUrlNormalized/api/health"
  $deadline = (Get-Date).AddSeconds($HealthTimeoutSeconds)

  Write-AutoStep "A aguardar healthcheck em $healthUrl..."
  do {
    try {
      $health = Invoke-HealthRequest -HealthUrl $healthUrl
      if ($health.status -eq 'ok') {
        Write-AutoStep "Healthcheck OK: instance=$($health.instance), database=$($health.database)"
        return
      }
    }
    catch {
      Start-Sleep -Seconds 3
      continue
    }

    Start-Sleep -Seconds 3
  } while ((Get-Date) -lt $deadline)

  throw "Timeout a aguardar /api/health em $healthUrl."
}

Push-Location $projectRoot
try {
  Write-AutoStep "A validar Docker e Docker Compose..."
  Assert-DockerReady

  Ensure-LocalTlsCertificate

  if ($ForceSeed) {
    Write-AutoStep "FORCE_SEED=true ativo para recriar dados de demonstracao."
    $env:FORCE_SEED = 'true'
  }

  Write-AutoStep "A validar configuracao Docker Compose..."
  Invoke-CheckedPowerShellScript -Path (Join-Path $PSScriptRoot 'compose-local.ps1') -ScriptArgs @('config', '-Quiet')

  $upArgs = @('up')
  if (-not $NoBuild) {
    $upArgs += '-Build'
  }
  if (-not $NoDetach) {
    $upArgs += '-Detach'
  }

  Write-AutoStep "A arrancar servicos locais..."
  Invoke-CheckedPowerShellScript -Path (Join-Path $PSScriptRoot 'compose-local.ps1') -ScriptArgs $upArgs

  if (-not $SkipHealthCheck) {
    Wait-ForServiceHealth
  }

  if ($RunDemoValidation) {
    Write-AutoStep "A executar validacao funcional da demo..."
    Invoke-CheckedPowerShellScript -Path (Join-Path $PSScriptRoot 'validate-demo.ps1') -ScriptArgs @('-BaseUrl', $baseUrlNormalized, '-SkipCertificateCheck')
  }

  Write-AutoStep "Servicos prontos."
  Write-Host "Frontend principal: $baseUrlNormalized"
  Write-Host "Healthcheck: $baseUrlNormalized/api/health"
  Write-Host "LB standby local: https://127.0.0.1:8443"
}
finally {
  Pop-Location
}
