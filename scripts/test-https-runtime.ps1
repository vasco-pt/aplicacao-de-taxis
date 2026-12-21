[CmdletBinding()]
param(
  [string]$HttpBaseUrl = 'http://localhost',
  [string]$HttpsBaseUrl = 'https://localhost',
  [string]$RedirectPath = '/nginx-health',
  [string]$HealthPath = '/nginx-health',
  [string]$ApiHealthPath = '/api/health',
  [int]$ExpectedRedirectStatus = 308,
  [int]$TimeoutSeconds = 10,
  [string]$OutputDir = 'test-results\https-runtime',
  [switch]$StrictCertificate
)

Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'

$projectRoot = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
$resolvedOutputDir = Join-Path $projectRoot $OutputDir
$timestamp = Get-Date -Format 'yyyyMMddHHmmss'
$logPath = Join-Path $resolvedOutputDir "https-runtime-$timestamp.log"
$summaryPath = Join-Path $resolvedOutputDir "https-runtime-$timestamp.md"
$script:LogLines = New-Object System.Collections.Generic.List[string]

function Require-Command {
  param([Parameter(Mandatory = $true)][string]$Name)

  if (-not (Get-Command $Name -ErrorAction SilentlyContinue)) {
    throw "O comando '$Name' nao esta disponivel no PATH."
  }
}

function Write-Log {
  param([Parameter(Mandatory = $true)][string]$Message)

  $line = "[{0}] {1}" -f (Get-Date -Format 'yyyy-MM-dd HH:mm:ss'), $Message
  $script:LogLines.Add($line) | Out-Null
  Write-Host $line
}

function Join-Url {
  param(
    [Parameter(Mandatory = $true)][string]$BaseUrl,
    [Parameter(Mandatory = $true)][string]$Path
  )

  $normalizedBase = $BaseUrl.TrimEnd('/')
  $normalizedPath = $Path
  if (-not $normalizedPath.StartsWith('/')) {
    $normalizedPath = "/$normalizedPath"
  }

  return "$normalizedBase$normalizedPath"
}

function Invoke-Curl {
  param([Parameter(Mandatory = $true)][string[]]$Arguments)

  Write-Log "curl.exe $($Arguments -join ' ')"
  $output = & curl.exe @Arguments 2>&1
  $exitCode = $LASTEXITCODE
  $text = ($output | Out-String).Trim()

  if (-not [string]::IsNullOrWhiteSpace($text)) {
    foreach ($line in ($text -split "`r?`n")) {
      Write-Log "  $line"
    }
  }

  if ($exitCode -ne 0) {
    throw "curl.exe terminou com codigo $exitCode."
  }

  return $text
}

function Get-HttpStatusCode {
  param([Parameter(Mandatory = $true)][string]$Headers)

  foreach ($line in ($Headers -split "`r?`n")) {
    if ($line -match '^HTTP/\S+\s+(\d{3})\b') {
      return [int]$Matches[1]
    }
  }

  throw 'Nao foi encontrado status HTTP nos headers.'
}

function Get-HeaderValue {
  param(
    [Parameter(Mandatory = $true)][string]$Headers,
    [Parameter(Mandatory = $true)][string]$Name
  )

  foreach ($line in ($Headers -split "`r?`n")) {
    if ($line -match "^$([regex]::Escape($Name)):\s*(.+)$") {
      return $Matches[1].Trim()
    }
  }

  return ''
}

function New-Summary {
  param(
    [Parameter(Mandatory = $true)][int]$RedirectStatus,
    [Parameter(Mandatory = $true)][string]$RedirectLocation,
    [Parameter(Mandatory = $true)][string]$NginxHealth,
    [Parameter(Mandatory = $true)][string]$ApiHealth
  )

  $lines = @(
    '# US-00 TST.15 - Evidencia runtime HTTPS',
    '',
    "Data: $(Get-Date -Format 'yyyy-MM-dd HH:mm:ss')",
    '',
    '## Alvos',
    '',
    "- HTTP: $HttpBaseUrl",
    "- HTTPS: $HttpsBaseUrl",
    "- Redirect path: $RedirectPath",
    "- Health path: $HealthPath",
    "- API health path: $ApiHealthPath",
    '',
    '## Resultado',
    '',
    "- HTTP redirect status: $RedirectStatus",
    "- HTTP redirect location: $RedirectLocation",
    "- HTTPS nginx health: $NginxHealth",
    "- HTTPS API health: $ApiHealth",
    '',
    'Conclusao: HTTPS runtime validado e HTTP redireciona para HTTPS.',
    '',
    '## Log',
    '',
    "Log completo: $logPath"
  )

  Set-Content -LiteralPath $summaryPath -Value $lines -Encoding UTF8
}

Require-Command curl.exe
New-Item -ItemType Directory -Force -Path $resolvedOutputDir | Out-Null

$httpRedirectUrl = Join-Url -BaseUrl $HttpBaseUrl -Path $RedirectPath
$httpsHealthUrl = Join-Url -BaseUrl $HttpsBaseUrl -Path $HealthPath
$httpsApiHealthUrl = Join-Url -BaseUrl $HttpsBaseUrl -Path $ApiHealthPath
$tlsArgs = @()
if (-not $StrictCertificate) {
  $tlsArgs += '-k'
}

Write-Log 'US-00 TST.15 - validacao runtime HTTPS e HTTP -> HTTPS'
Write-Log "HTTP redirect URL: $httpRedirectUrl"
Write-Log "HTTPS health URL : $httpsHealthUrl"
Write-Log "API health URL   : $httpsApiHealthUrl"

$redirectHeaders = Invoke-Curl -Arguments @(
  '--silent', '--show-error',
  '--head',
  '--connect-timeout', '5',
  '--max-time', [string]$TimeoutSeconds,
  $httpRedirectUrl
)

$redirectStatus = Get-HttpStatusCode -Headers $redirectHeaders
$redirectLocation = Get-HeaderValue -Headers $redirectHeaders -Name 'Location'

if ($redirectStatus -ne $ExpectedRedirectStatus) {
  throw "Status de redirecionamento esperado $ExpectedRedirectStatus, recebido $redirectStatus."
}

if (-not $redirectLocation.StartsWith('https://')) {
  throw "Header Location nao aponta para HTTPS: $redirectLocation"
}

$nginxHealth = Invoke-Curl -Arguments ($tlsArgs + @(
  '--silent', '--show-error',
  '--connect-timeout', '5',
  '--max-time', [string]$TimeoutSeconds,
  $httpsHealthUrl
))

if ($nginxHealth.Trim() -ne 'nginx ok') {
  throw "Resposta inesperada em ${httpsHealthUrl}: $nginxHealth"
}

$apiHealth = Invoke-Curl -Arguments ($tlsArgs + @(
  '--silent', '--show-error',
  '--connect-timeout', '5',
  '--max-time', [string]$TimeoutSeconds,
  $httpsApiHealthUrl
))

$apiHealthJson = $apiHealth | ConvertFrom-Json
if ($apiHealthJson.status -ne 'ok') {
  throw "API health sem status ok: $apiHealth"
}

if ($apiHealthJson.database -ne 'connected') {
  throw "API health sem base de dados ligada: $apiHealth"
}

Write-Log 'Resultado: OK'
New-Summary -RedirectStatus $redirectStatus -RedirectLocation $redirectLocation -NginxHealth $nginxHealth.Trim() -ApiHealth $apiHealth
Set-Content -LiteralPath $logPath -Value $script:LogLines -Encoding UTF8

Write-Host ''
Write-Host 'US-00 TST.15 validada com sucesso.'
Write-Host "Resumo: $summaryPath"
Write-Host "Log   : $logPath"
