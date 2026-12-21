<#
.SYNOPSIS
  Enunciado: create_lb_backup (versao Google Cloud).
  Cria a VM do load balancer de reserva (LB2) em modo standby (sem IP publico),
  configurada para encaminhar para os mesmos servidores aplicacionais que o LB1.

.DESCRIPTION
  Acoes reais em GCloud:
   1. Cria a VM LB2 (tag ptir-lb, IP privado fixo, SEM IP publico). O IP publico
      estatico fica no LB1 ativo; so e reatribuido a LB2 no failover (promote_lb_backup).
   2. Copia de uma VM de LB de referencia (por omissao ptir-lb-1-w2) a metadata de
      artefacto e a lista de backends (ptir-backend-targets), para LB2 servir o
      mesmo pool.
   3. O startup script arranca o Nginx 'lb-1' dentro da VM LB2.

.EXAMPLE
  powershell -ExecutionPolicy Bypass -File .\scripts\gcloud\create_lb_backup.ps1 `
    -ProjectId o-teu-projeto-gcp -Zone europe-west2-b `
    -LbBackupName ptir-lb-2-w2 -PrivateIp 10.154.0.25
#>
[CmdletBinding()]
param(
  [Parameter(Mandatory = $true)][string]$ProjectId,
  [Parameter(Mandatory = $true)][string]$Zone,
  [string]$LbBackupName = 'ptir-lb-2-w2',
  [string]$PrivateIp = '10.154.0.25',

  [string]$Region = '',
  [string]$Network = 'default',
  [string]$Subnet = 'default',
  [string]$ReferenceLbName = 'ptir-lb-1-w2',
  [string]$MachineType = 'e2-medium',
  [string]$BaseImageFamily = 'ubuntu-2204-lts',
  [string]$BaseImageProject = 'ubuntu-os-cloud',
  [int]$BootDiskSizeGb = 20,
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

if ([string]::IsNullOrWhiteSpace($Region)) {
  $Region = Resolve-RegionFromZone -Value $Zone
}
$startupScript = Get-StartupScriptPath

if (Test-InstanceExists -ProjectId $ProjectId -Zone $Zone -Name $LbBackupName) {
  Write-Host "A VM LB2 '$LbBackupName' ja existe. A garantir que esta RUNNING (standby)."
  Start-InstanceIfStopped -ProjectId $ProjectId -Zone $Zone -Name $LbBackupName
}
else {
  Assert-Confirmed -Action "Criar VM de LB de reserva '$LbBackupName' ($PrivateIp, standby sem IP publico)" -Force:$Force

  Write-Host "A ler metadata de referencia de '$ReferenceLbName'..."
  $reference = Get-Instance -ProjectId $ProjectId -Zone $Zone -Name $ReferenceLbName
  $bucket = Get-InstanceMetadataValue -Instance $reference -Key 'ptir-artifact-bucket'
  $object = Get-InstanceMetadataValue -Instance $reference -Key 'ptir-artifact-object'
  $targets = Get-InstanceMetadataValue -Instance $reference -Key 'ptir-backend-targets'
  $publicDns = Get-InstanceMetadataValue -Instance $reference -Key 'ptir-public-dns'
  $composeProject = Get-InstanceMetadataValue -Instance $reference -Key 'ptir-compose-project'
  $jwt = Get-InstanceMetadataValue -Instance $reference -Key 'ptir-jwt-secret'
  $token = Get-InstanceMetadataValue -Instance $reference -Key 'ptir-token-expiration'
  $salt = Get-InstanceMetadataValue -Instance $reference -Key 'ptir-salt-rounds'

  if ([string]::IsNullOrWhiteSpace($bucket) -or [string]::IsNullOrWhiteSpace($object)) {
    throw "A VM de referencia '$ReferenceLbName' nao tem metadata de artefacto. Corre primeiro o deploy."
  }
  if ([string]::IsNullOrWhiteSpace($targets)) {
    throw "A VM de referencia '$ReferenceLbName' nao tem 'ptir-backend-targets'. Nao sei que backends configurar."
  }
  if ([string]::IsNullOrWhiteSpace($composeProject)) { $composeProject = 'ptir' }

  $metaPairs = @(
    'ptir-role=lb',
    'ptir-lb-bind-ip=0.0.0.0',
    "ptir-backend-targets=$targets",
    "ptir-public-dns=$publicDns",
    "ptir-artifact-bucket=$bucket",
    "ptir-artifact-object=$object",
    "ptir-compose-project=$composeProject",
    "ptir-jwt-secret=$jwt",
    "ptir-token-expiration=$token",
    "ptir-salt-rounds=$salt"
  )

  Write-Host "A criar VM LB2 '$LbBackupName' ($PrivateIp, standby)..."
  Invoke-GCloud -Args @(
    'compute', 'instances', 'create', $LbBackupName,
    "--project=$ProjectId", "--zone=$Zone",
    "--machine-type=$MachineType",
    "--network=$Network", "--subnet=$Subnet",
    "--private-network-ip=$PrivateIp",
    '--no-address',
    "--boot-disk-size=${BootDiskSizeGb}GB",
    '--tags=ptir-lb',
    '--scopes=https://www.googleapis.com/auth/cloud-platform',
    "--image-family=$BaseImageFamily", "--image-project=$BaseImageProject",
    "--metadata=$($metaPairs -join ',')",
    "--metadata-from-file=startup-script=$startupScript"
  ) | Out-Null
  Write-Host "  OK: VM LB2 '$LbBackupName' criada. O startup script arranca o Nginx."
}

Write-Host 'A aguardar SSH e o Nginx interno em LB2...'
Wait-VmSshReady -ProjectId $ProjectId -Zone $Zone -Instance $LbBackupName -SshUser $SshUser -Attempts 30 -DelaySeconds 8 | Out-Null
$healthCmd = 'for i in $(seq 1 30); do curl -fsSk https://127.0.0.1/nginx-health >/dev/null 2>&1 && echo READY && exit 0; sleep 5; done; echo NOTREADY; exit 1'
$health = Invoke-VmSshRaw -ProjectId $ProjectId -Zone $Zone -Instance $LbBackupName -Command $healthCmd -SshUser $SshUser
if ($health.ExitCode -eq 0) {
  Write-Host "  OK: Nginx de LB2 responde internamente a /nginx-health."
}
else {
  Write-Warning "LB2 ainda nao respondeu internamente. Verifica: sudo tail -n 80 /var/log/ptir-startup.log"
}

Write-Host ''
Write-Host 'create_lb_backup (GCloud) concluido.'
Write-Host "  LB2 standby : $LbBackupName ($PrivateIp), SEM IP publico."
Write-Host '  Failover    : powershell -ExecutionPolicy Bypass -File .\scripts\gcloud\promote_lb_backup.ps1 ...'
