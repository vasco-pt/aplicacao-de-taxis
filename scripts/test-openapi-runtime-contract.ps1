param(
  [string]$BaseUrl = 'http://localhost:5000',
  [string]$OpenApiPath = 'docs\openapi.yaml',
  [string]$AdminNif = '999999999',
  [string]$AdminPassword = 'admin123',
  [switch]$SkipCertificateCheck
)

Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'

function Require-Command {
  param([Parameter(Mandatory = $true)][string]$Name)

  if (-not (Get-Command $Name -ErrorAction SilentlyContinue)) {
    throw "Comando '$Name' nao encontrado."
  }
}

$projectRoot = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
$backendRoot = Join-Path $projectRoot 'app\backend'
$validatorPath = Join-Path $backendRoot 'scripts\validate-openapi-runtime-contract.js'
if ([System.IO.Path]::IsPathRooted($OpenApiPath)) {
  $openApiFullPath = (Resolve-Path $OpenApiPath).Path
}
else {
  $openApiFullPath = (Resolve-Path (Join-Path $projectRoot $OpenApiPath)).Path
}

if (-not (Test-Path $validatorPath)) {
  throw "Validador TST.23 nao encontrado: $validatorPath"
}

Require-Command node

$arguments = @(
  $validatorPath,
  '--base-url', $BaseUrl,
  '--openapi', $openApiFullPath,
  '--admin-nif', $AdminNif,
  '--admin-password', $AdminPassword
)

if ($SkipCertificateCheck) {
  $arguments += '--skip-certificate-check'
}

Write-Host "[US-00 TST.23] A validar contrato OpenAPI contra runtime real..."
Push-Location $backendRoot
try {
  & node @arguments
  if ($LASTEXITCODE -ne 0) {
    throw "Validacao OpenAPI/runtime falhou com codigo $LASTEXITCODE."
  }
}
finally {
  Pop-Location
}
