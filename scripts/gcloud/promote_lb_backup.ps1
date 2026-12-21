<#
.SYNOPSIS
  Enunciado: promote_lb_backup (versao Google Cloud).
  Promove o LB2 a balanceador ativo, reatribuindo o IP publico estatico do sistema
  da VM LB1 para a VM LB2.

.DESCRIPTION
  Failover real ao nivel de Google Cloud:
   1. Determina o IP publico estatico do sistema (reservado). Se o LB1 ainda tiver
      um IP efemero, reserva-o primeiro para poder ser movido.
   2. Remove o access-config (IP externo) da VM LB1.
   3. Garante o Nginx 'lb-1' a correr dentro da VM LB2.
   4. Associa o MESMO IP estatico a VM LB2 (add-access-config).
   5. Indica como validar a entrada publica.

  Assim os clientes que usam https://<IP-estatico> passam a ser servidos por LB2
  sem mudar de endereco.

.EXAMPLE
  powershell -ExecutionPolicy Bypass -File .\scripts\gcloud\promote_lb_backup.ps1 `
    -ProjectId o-teu-projeto-gcp -Zone europe-west2-b `
    -PrimaryLbName ptir-lb-1-w2 -BackupLbName ptir-lb-2-w2 -Force
#>
[CmdletBinding()]
param(
  [Parameter(Mandatory = $true)][string]$ProjectId,
  [Parameter(Mandatory = $true)][string]$Zone,
  [string]$Region = '',
  [string]$PrimaryLbName = 'ptir-lb-1-w2',
  [string]$BackupLbName = 'ptir-lb-2-w2',
  [string]$AddressName = 'ptir-lb-1-static-ip',
  [string]$NetworkInterface = 'nic0',
  [string]$AccessConfigName = 'external-nat',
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

foreach ($vm in @($PrimaryLbName, $BackupLbName)) {
  if (-not (Test-InstanceExists -ProjectId $ProjectId -Zone $Zone -Name $vm)) {
    throw "A VM '$vm' nao existe. Cria o LB2 primeiro com create_lb_backup.ps1."
  }
}

Assert-Confirmed -Action "Mover o IP publico estatico de '$PrimaryLbName' para '$BackupLbName'" -Force:$Force

# 1. Determinar o IP estatico do sistema
$primary = Get-Instance -ProjectId $ProjectId -Zone $Zone -Name $PrimaryLbName
$primaryIp = Get-InstanceExternalIp -Instance $primary
$primaryAcName = Get-AccessConfigName -Instance $primary -NetworkInterface $NetworkInterface

$staticIp = Ensure-ReservedStaticIp -ProjectId $ProjectId -Region $Region -Name $AddressName -ExistingIp $primaryIp
Write-Host "IP publico estatico do sistema: $staticIp"

# 2. Remover o IP externo do LB1 (se ainda o tiver)
if (-not [string]::IsNullOrWhiteSpace($primaryIp)) {
  $acToRemove = if (-not [string]::IsNullOrWhiteSpace($primaryAcName)) { $primaryAcName } else { $AccessConfigName }
  Write-Host "A remover o IP externo de '$PrimaryLbName' (access-config '$acToRemove')..."
  Invoke-GCloud -Args @(
    'compute', 'instances', 'delete-access-config', $PrimaryLbName,
    "--project=$ProjectId", "--zone=$Zone",
    "--network-interface=$NetworkInterface",
    "--access-config-name=$acToRemove"
  ) | Out-Null
  Write-Host "  OK: '$PrimaryLbName' ja nao tem IP publico."
}
else {
  Write-Host "'$PrimaryLbName' ja nao tinha IP externo; continuo."
}

# 3. Garantir Nginx a correr no LB2
Start-InstanceIfStopped -ProjectId $ProjectId -Zone $Zone -Name $BackupLbName
Wait-VmSshReady -ProjectId $ProjectId -Zone $Zone -Instance $BackupLbName -SshUser $SshUser -Attempts 20 -DelaySeconds 6 | Out-Null
Write-Host "A garantir Nginx 'lb-1' a correr em '$BackupLbName'..."
$ensureCmd = 'if [ "$(sudo docker inspect -f "{{.State.Running}}" lb-1 2>/dev/null)" != "true" ]; then sudo docker start lb-1 >/dev/null 2>&1 || true; fi; sleep 2; sudo docker ps --filter name=lb-1 --format "{{.Names}} {{.Status}}"'
$state = Invoke-VmSshChecked -ProjectId $ProjectId -Zone $Zone -Instance $BackupLbName -Command $ensureCmd -SshUser $SshUser
Write-Host $state

# 4. Associar o IP estatico ao LB2 (idempotente)
$backup = Get-Instance -ProjectId $ProjectId -Zone $Zone -Name $BackupLbName
$backupIp = Get-InstanceExternalIp -Instance $backup
if ($backupIp -eq $staticIp) {
  Write-Host "  '$BackupLbName' ja tem o IP $staticIp; sem alteracoes."
}
else {
  if (-not [string]::IsNullOrWhiteSpace($backupIp)) {
    $backupAcName = Get-AccessConfigName -Instance $backup -NetworkInterface $NetworkInterface
    $acToRemove = if (-not [string]::IsNullOrWhiteSpace($backupAcName)) { $backupAcName } else { $AccessConfigName }
    Write-Host "A remover IP externo atual de '$BackupLbName' (access-config '$acToRemove')..."
    Invoke-GCloud -Args @(
      'compute', 'instances', 'delete-access-config', $BackupLbName,
      "--project=$ProjectId", "--zone=$Zone",
      "--network-interface=$NetworkInterface",
      "--access-config-name=$acToRemove"
    ) | Out-Null
  }
  Write-Host "A associar o IP estatico $staticIp a '$BackupLbName'..."
  Invoke-GCloud -Args @(
    'compute', 'instances', 'add-access-config', $BackupLbName,
    "--project=$ProjectId", "--zone=$Zone",
    "--network-interface=$NetworkInterface",
    "--access-config-name=$AccessConfigName",
    "--address=$staticIp"
  ) | Out-Null
  Write-Host "  OK: '$BackupLbName' e agora o LB ativo em $staticIp."
}

Write-Host ''
Write-Host 'promote_lb_backup (GCloud) concluido.'
Write-Host "  Novo LB ativo : $BackupLbName"
Write-Host "  IP publico    : $staticIp  (inalterado para os clientes)"
Write-Host 'Validar (pode demorar alguns segundos a propagar):'
Write-Host "  curl.exe -k https://$staticIp/nginx-health"
Write-Host "  curl.exe -k https://$staticIp/api/health"
Write-Host ''
Write-Host "Para repor o LB1 como ativo mais tarde: kill o Nginx de LB2 e volta a correr promote com os papeis trocados, ou reassocia o IP a $PrimaryLbName."
