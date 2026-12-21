<#
.SYNOPSIS
  Enunciado: kill_db_primary (versao Google Cloud).
  Simula a falha do no primario do MongoDB na VM de BD cloud, para demonstrar a
  eleicao automatica de um novo primario no rs0.

.DESCRIPTION
  Executa o script kill_db_primary.sh localmente (este script usa gcloud compute ssh
  internamente para interagir com as VMs de BD, pelo que nao deve ser executado dentro
  de uma VM remota). Logica:
   - auto-deteta qual VM do replica set rs0 e actualmente PRIMARY;
   - para essa VM com 'gcloud compute instances stop' (simulando falha fisica);
   - aguarda a eleicao automatica de um novo PRIMARY pelo MongoDB.

  Tambem pode parar a propria VM (-Mode StopVm) explicitamente por numero (-DbName).

.EXAMPLE
  powershell -ExecutionPolicy Bypass -File .\scripts\gcloud\kill_db_primary.ps1 `
    -ProjectId o-teu-projeto-gcp -Zone europe-west2-b -Force
#>
[CmdletBinding()]
param(
  [Parameter(Mandatory = $true)][string]$ProjectId,
  [Parameter(Mandatory = $true)][string]$Zone,
  [string]$DbName = 'ptir-db-1-w2',
  [ValidateSet('StopPrimaryProcess', 'StopVm')]
  [string]$Mode = 'StopPrimaryProcess',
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

if (-not (Test-InstanceExists -ProjectId $ProjectId -Zone $Zone -Name $DbName)) {
  throw "A VM de BD '$DbName' nao existe no projeto $ProjectId / zona $Zone."
}
$vmStatus = Get-InstanceStatus -Instance (Get-Instance -ProjectId $ProjectId -Zone $Zone -Name $DbName)
if ($vmStatus -ne 'RUNNING') {
  Write-Host "VM '$DbName' ja esta parada (status: $vmStatus). Kill ja executado anteriormente."
  exit 0
}

if ($Mode -eq 'StopVm') {
  Assert-Confirmed -Action "Parar TODA a VM de BD '$DbName' (failover ao nivel de VM)" -Force:$Force
  Write-Host "A parar a VM '$DbName'..."
  Invoke-GCloud -Args @('compute', 'instances', 'stop', $DbName, "--project=$ProjectId", "--zone=$Zone") | Out-Null
  Write-Host "  OK: VM '$DbName' parada. Sem segunda VM de BD, o rs0 perde quorum (ver nota de arquitetura)."
  Write-Host "  Repor com: gcloud compute instances start $DbName --project=$ProjectId --zone=$Zone"
  return
}

Assert-Confirmed -Action "Parar a VM primaria do MongoDB '$DbName' (eleicao automatica no rs0)" -Force:$Force

$root = Get-RepoRoot
$scriptPath = Join-Path $root 'scripts' 'db' 'kill_db_primary.sh'
if (-not (Test-Path $scriptPath)) {
  throw "Script nao encontrado: $scriptPath"
}

Write-Host "A executar kill_db_primary.sh localmente..."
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
  throw "kill_db_primary.sh falhou com codigo $exitCode."
}

Write-Host ''
Write-Host 'kill_db_primary (GCloud) concluido.'
Write-Host 'Se nao houver eleicao automatica, promove o backup:'
Write-Host "  powershell -ExecutionPolicy Bypass -File .\scripts\gcloud\promote_db_backup.ps1 -ProjectId $ProjectId -Zone $Zone"
