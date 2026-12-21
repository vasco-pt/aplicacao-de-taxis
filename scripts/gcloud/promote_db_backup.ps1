<#
.SYNOPSIS
  Enunciado: promote_db_backup (versao Google Cloud).
  Promove o no de reserva do MongoDB a primario gravavel na VM de BD cloud.

.DESCRIPTION
  Executa o script promote_db_backup.sh localmente (este script usa gcloud compute ssh
  internamente para interagir com as VMs de BD, pelo que nao deve ser executado dentro
  de uma VM remota). Logica:
   1. Verifica se mongo-backup em db-2 ja e PRIMARY (auto-eleicao apos kill).
   2. Se db-1 esta a correr, forca stepDown + stepUp (promoção manual).
   3. Aguarda confirmacao e mostra o estado do replica set.

.EXAMPLE
  powershell -ExecutionPolicy Bypass -File .\scripts\gcloud\promote_db_backup.ps1 `
    -ProjectId o-teu-projeto-gcp -Zone europe-west2-b -Force
#>
[CmdletBinding()]
param(
  [Parameter(Mandatory = $true)][string]$ProjectId,
  [Parameter(Mandatory = $true)][string]$Zone,
  [string]$DbName = 'ptir-db-1-w2',
  [string]$SshUser = '',
  [switch]$Force
)

Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'
if (Get-Variable -Name PSNativeCommandUseErrorActionPreference -ErrorAction SilentlyContinue) {
  $PSNativeCommandUseErrorActionPreference = $false
}
. (Join-Path $PSScriptRoot '_gcloud_common.ps1')
Initialize-GCloud

Assert-Confirmed -Action "Promover mongo-backup a primario gravavel (replica set rs0)" -Force:$Force

$root = Get-RepoRoot
$scriptPath = Join-Path $root 'scripts' 'db' 'promote_db_backup.sh'
if (-not (Test-Path $scriptPath)) {
  throw "Script nao encontrado: $scriptPath"
}

Write-Host "A executar promote_db_backup.sh localmente..."
$prevEap = $ErrorActionPreference
$ErrorActionPreference = 'Continue'
try {
  & bash $scriptPath 2>&1 | ForEach-Object { Write-Host $_ }
  $exitCode = $LASTEXITCODE
}
finally {
  $ErrorActionPreference = $prevEap
}
if ($exitCode -ne 0) {
  throw "promote_db_backup.sh falhou com codigo $exitCode."
}

Write-Host ''
Write-Host 'promote_db_backup (GCloud) concluido.'
Write-Host 'Validar a partir do cliente que a app continua a escrever/ler:'
Write-Host '  curl.exe -k https://<IP-LB>/api/health   (database: connected)'
