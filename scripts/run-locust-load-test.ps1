param(
  [string]$BaseUrl = 'https://localhost',
  [int]$Users = 20,
  [int]$SpawnRate = 5,
  [string]$RunTime = '1m',
  [switch]$WebUi,
  [int]$WebPort = 8089,
  [switch]$VerifyTls,
  [switch]$IncludeNginxHealth,
  [switch]$DryRun,
  [ValidateSet('Auto', 'Local', 'Docker')]
  [string]$Runner = 'Auto',
  [string]$DockerImage = 'locustio/locust:latest'
)

Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'

function Get-RepoRoot {
  $scriptDir = Split-Path -Parent $PSCommandPath
  return (Resolve-Path (Join-Path $scriptDir '..')).Path
}

function Convert-BaseUrlForDocker {
  param([Parameter(Mandatory = $true)][string]$Url)

  $uri = [Uri]$Url
  if ($uri.Host -ne 'localhost' -and $uri.Host -ne '127.0.0.1') {
    return $Url
  }

  $builder = [UriBuilder]$uri
  $builder.Host = 'host.docker.internal'
  return $builder.Uri.AbsoluteUri.TrimEnd('/')
}

function Get-LocustArgs {
  param(
    [Parameter(Mandatory = $true)][string]$LocustFile,
    [Parameter(Mandatory = $true)][string]$HostUrl,
    [Parameter(Mandatory = $true)][bool]$UseWebUi,
    [Parameter(Mandatory = $true)][bool]$RunsInDocker
  )

  $args = @(
    '-f', $LocustFile,
    '--host', $HostUrl
  )

  if ($UseWebUi) {
    $webHost = if ($RunsInDocker) { '0.0.0.0' } else { '127.0.0.1' }
    $args += @('--web-host', $webHost, '--web-port', [string]$WebPort)
  }
  else {
    $args += @(
      '--headless',
      '--users', [string]$Users,
      '--spawn-rate', [string]$SpawnRate,
      '--run-time', $RunTime,
      '--only-summary'
    )
  }

  return $args
}

function Format-CommandPreview {
  param(
    [Parameter(Mandatory = $true)][string]$Executable,
    [Parameter(Mandatory = $true)][string[]]$Arguments
  )

  $previewArgs = $Arguments | ForEach-Object {
    if ($_ -match '\s') {
      return "`"$_`""
    }

    return $_
  }

  return "$Executable $($previewArgs -join ' ')"
}

function Invoke-LocalLocust {
  param(
    [Parameter(Mandatory = $true)][string]$LocustFile,
    [Parameter(Mandatory = $true)][string]$HostUrl
  )

  $oldVerifyTls = $env:LOCUST_VERIFY_TLS
  $oldIncludeNginxHealth = $env:LOCUST_INCLUDE_NGINX_HEALTH
  try {
    $env:LOCUST_VERIFY_TLS = if ($VerifyTls) { 'true' } else { 'false' }
    $env:LOCUST_INCLUDE_NGINX_HEALTH = if ($IncludeNginxHealth) { 'true' } else { 'false' }
    $args = Get-LocustArgs `
      -LocustFile $LocustFile `
      -HostUrl $HostUrl `
      -UseWebUi ([bool]$WebUi.IsPresent) `
      -RunsInDocker $false

    Write-Host "[US-00 TEST.01] A executar Locust local contra $HostUrl"
    if ($WebUi) {
      Write-Host "[US-00 TEST.01] UI: http://127.0.0.1:$WebPort"
    }
    if ($DryRun) {
      Write-Host "[US-00 TEST.01] Dry run: $(Format-CommandPreview -Executable 'locust' -Arguments $args)"
      return
    }

    & locust @args
    if ($LASTEXITCODE -ne 0) {
      throw "Locust terminou com codigo $LASTEXITCODE."
    }
  }
  finally {
    if ($null -eq $oldVerifyTls) {
      Remove-Item Env:LOCUST_VERIFY_TLS -ErrorAction SilentlyContinue
    }
    else {
      $env:LOCUST_VERIFY_TLS = $oldVerifyTls
    }

    if ($null -eq $oldIncludeNginxHealth) {
      Remove-Item Env:LOCUST_INCLUDE_NGINX_HEALTH -ErrorAction SilentlyContinue
    }
    else {
      $env:LOCUST_INCLUDE_NGINX_HEALTH = $oldIncludeNginxHealth
    }
  }
}

function Invoke-DockerLocust {
  param(
    [Parameter(Mandatory = $true)][string]$LoadTestsDir,
    [Parameter(Mandatory = $true)][string]$HostUrl
  )

  $dockerHostUrl = Convert-BaseUrlForDocker -Url $HostUrl
  $verifyValue = if ($VerifyTls) { 'true' } else { 'false' }
  $includeNginxHealthValue = if ($IncludeNginxHealth) { 'true' } else { 'false' }
  $portBinding = "127.0.0.1:${WebPort}:8089"
  $volumeBinding = "${LoadTestsDir}:/mnt/locust:ro"
  $args = @(
    'run',
    '--rm',
    '-e', "LOCUST_VERIFY_TLS=$verifyValue",
    '-e', "LOCUST_INCLUDE_NGINX_HEALTH=$includeNginxHealthValue",
    '-v', $volumeBinding
  )

  if ($WebUi) {
    $args += @('-p', $portBinding)
  }

  $locustArgs = Get-LocustArgs `
    -LocustFile '/mnt/locust/locustfile.py' `
    -HostUrl $dockerHostUrl `
    -UseWebUi ([bool]$WebUi.IsPresent) `
    -RunsInDocker $true
  $args += @($DockerImage)
  $args += $locustArgs

  Write-Host "[US-00 TEST.01] A executar Locust em Docker contra $dockerHostUrl"
  if ($HostUrl -ne $dockerHostUrl) {
    Write-Host "[US-00 TEST.01] BaseUrl original no host: $HostUrl"
  }
  if ($WebUi) {
    Write-Host "[US-00 TEST.01] UI: http://127.0.0.1:$WebPort"
  }
  if ($DryRun) {
    Write-Host "[US-00 TEST.01] Dry run: $(Format-CommandPreview -Executable 'docker' -Arguments $args)"
    return
  }

  & docker @args
  if ($LASTEXITCODE -ne 0) {
    throw "Docker/Locust terminou com codigo $LASTEXITCODE."
  }
}

$repoRoot = Get-RepoRoot
$loadTestsDir = Join-Path $repoRoot 'load-tests'
$locustFile = Join-Path $loadTestsDir 'locustfile.py'

if (-not (Test-Path -LiteralPath $locustFile)) {
  throw "Ficheiro Locust nao encontrado: $locustFile"
}

$resolvedRunner = $Runner
if ($resolvedRunner -eq 'Auto') {
  if (Get-Command locust -ErrorAction SilentlyContinue) {
    $resolvedRunner = 'Local'
  }
  elseif (Get-Command docker -ErrorAction SilentlyContinue) {
    $resolvedRunner = 'Docker'
  }
  else {
    throw "Instala Locust localmente ou Docker para correr o teste."
  }
}

if ($resolvedRunner -eq 'Local') {
  if (-not (Get-Command locust -ErrorAction SilentlyContinue)) {
    throw "Comando 'locust' nao encontrado. Instala com: pip install -r load-tests/requirements.txt"
  }
  Invoke-LocalLocust -LocustFile $locustFile -HostUrl $BaseUrl.TrimEnd('/')
}
else {
  if (-not (Get-Command docker -ErrorAction SilentlyContinue)) {
    throw "Comando 'docker' nao encontrado."
  }
  Invoke-DockerLocust -LoadTestsDir $loadTestsDir -HostUrl $BaseUrl.TrimEnd('/')
}
