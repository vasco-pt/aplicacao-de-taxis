<#
.SYNOPSIS
  Enunciado: create_lb (versao Google Cloud).
  Garante que o load balancer principal (LB1) cloud esta a correr e com o IP
  publico estatico reservado associado.

.DESCRIPTION
  Atua sobre a VM de LB real (por omissao ptir-lb-1-w2):
   1. Arranca a VM se estiver parada e garante o container Nginx 'lb-1' a correr.
   2. Garante que o IP externo da VM e um endereco ESTATICO reservado (necessario
      para o failover LB1 -> LB2 poder reatribuir o mesmo IP).
   3. Mostra o IP publico e valida /nginx-health.

.EXAMPLE
  powershell -ExecutionPolicy Bypass -File .\scripts\gcloud\create_lb.ps1 `
    -ProjectId o-teu-projeto-gcp -Zone europe-west2-b
#>
[CmdletBinding()]
param(
  [Parameter(Mandatory = $true)][string]$ProjectId,
  [Parameter(Mandatory = $true)][string]$Zone,
  [string]$Region = '',
  [string]$LbName = 'ptir-lb-1-w2',
  [string]$AddressName = 'ptir-lb-static-ip',
  [string]$NetworkInterface = 'nic0',
  [string]$SshUser = '',
  [switch]$SkipStaticIp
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

if (-not (Test-InstanceExists -ProjectId $ProjectId -Zone $Zone -Name $LbName)) {
  throw "A VM de LB '$LbName' nao existe. Corre primeiro o deploy: bastion\scripts\deploy-gcloud.ps1 -CreateVms ..."
}

Start-InstanceIfStopped -ProjectId $ProjectId -Zone $Zone -Name $LbName
Wait-VmSshReady -ProjectId $ProjectId -Zone $Zone -Instance $LbName -SshUser $SshUser -Attempts 30 -DelaySeconds 8 | Out-Null

Write-Host "A garantir que o Nginx 'lb-1' esta a correr em '$LbName'..."
$ensureCmd = 'if [ "$(sudo docker inspect -f "{{.State.Running}}" lb-1 2>/dev/null)" != "true" ]; then sudo docker start lb-1 >/dev/null 2>&1 || true; fi; sleep 2; sudo docker ps --filter name=lb-1 --format "{{.Names}} {{.Status}}"'
$state = Invoke-VmSshChecked -ProjectId $ProjectId -Zone $Zone -Instance $LbName -Command $ensureCmd -SshUser $SshUser
Write-Host $state

# IP estatico
$instance = Get-Instance -ProjectId $ProjectId -Zone $Zone -Name $LbName
$currentIp = Get-InstanceExternalIp -Instance $instance

if ($SkipStaticIp) {
  Write-Host 'Reserva de IP estatico ignorada (-SkipStaticIp).'
}
else {
  if ([string]::IsNullOrWhiteSpace($currentIp)) {
    Write-Host "'$LbName' nao tem IP externo. A reservar e a associar um IP estatico..."
    $staticIp = Ensure-ReservedStaticIp -ProjectId $ProjectId -Region $Region -Name $AddressName
    Invoke-GCloud -Args @(
      'compute', 'instances', 'add-access-config', $LbName,
      "--project=$ProjectId", "--zone=$Zone",
      "--network-interface=$NetworkInterface",
      "--address=$staticIp"
    ) | Out-Null
    $currentIp = $staticIp
  }
  else {
    $staticIp = Ensure-ReservedStaticIp -ProjectId $ProjectId -Region $Region -Name $AddressName -ExistingIp $currentIp
    if ($staticIp -ne $currentIp) {
      Write-Warning "O IP atual ($currentIp) difere do reservado '$AddressName' ($staticIp). Mantive o IP atual; nao troquei automaticamente."
    }
  }
  Write-Host "  IP publico estatico de '$LbName': $currentIp"
}

if (-not [string]::IsNullOrWhiteSpace($currentIp)) {
  Write-Host 'Validar a entrada publica a partir do cliente:'
  Write-Host "  curl.exe -k https://$currentIp/nginx-health"
  Write-Host "  curl.exe -k https://$currentIp/api/health"
}

Write-Host ''
Write-Host 'create_lb (GCloud) concluido.'
Write-Host "  LB principal: $LbName"
if (-not [string]::IsNullOrWhiteSpace($currentIp)) {
  Write-Host "  IP publico  : $currentIp"
}
