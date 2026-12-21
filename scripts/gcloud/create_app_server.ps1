<#
.SYNOPSIS
  Enunciado: create_app_server (versao Google Cloud).
  Cria uma NOVA VM de servidor aplicacional no Compute Engine, instala/configura a
  aplicacao via startup script + metadata e regista-a no(s) load balancer(s) por SSH.

.DESCRIPTION
  Acoes reais em GCloud:
   1. Cria a VM aplicacional (tag ptir-app, sem IP publico, IP privado fixo).
   2. A VM corre o startup script (scripts/setup/gcloud-startup.sh) que descarrega o
      artefacto e arranca backend-1/backend-2 (portas 5001/5002 no IP privado).
   3. Espera que o backend responda em http://127.0.0.1:5001/api/health.
   4. Acrescenta as entradas "server <ip>:<porta>" ao backend_pool.dynamic.conf do
      LB e recarrega o Nginx (docker exec lb-1 nginx -s reload).

  O artefacto, JWT e hosts de Mongo sao copiados de uma VM aplicacional de
  referencia ja existente (por omissao ptir-app-1-w2), para garantir que a nova
  instancia corre o mesmo codigo e usa a mesma base de dados.

.EXAMPLE
  powershell -ExecutionPolicy Bypass -File .\scripts\gcloud\create_app_server.ps1 `
    -ProjectId o-teu-projeto-gcp -Zone europe-west2-b `
    -AppName ptir-app-3-w2 -PrivateIp 10.154.0.25
#>
[CmdletBinding()]
param(
  [Parameter(Mandatory = $true)][string]$ProjectId,
  [Parameter(Mandatory = $true)][string]$Zone,
  [Parameter(Mandatory = $true)][string]$AppName,
  [Parameter(Mandatory = $true)][string]$PrivateIp,

  [string]$Region = '',
  [string]$Network = 'default',
  [string]$Subnet = 'default',
  [string]$ReferenceAppName = 'ptir-app-1-w2',
  [string[]]$LbNames = @('ptir-lb-1-w2'),
  [int[]]$BackendPorts = @(5001, 5002),
  [string]$MachineType = 'e2-medium',
  [string]$BaseImageFamily = 'ubuntu-2204-lts',
  [string]$BaseImageProject = 'ubuntu-os-cloud',
  [int]$BootDiskSizeGb = 20,
  [string]$SshUser = '',
  [switch]$SkipLbRegister,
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
$poolPath = '/opt/ptir-taxi-system/lb/nginx/backend_pool.dynamic.conf'

function Register-InLoadBalancer {
  param([string]$LbName, [string]$AppIp, [int[]]$Ports)

  $appendCmds = foreach ($p in $Ports) {
    $line = 'server ' + $AppIp + ':' + $p + ' max_fails=3 fail_timeout=10s;'
    'grep -qF "' + $line + '" ' + $poolPath + ' || echo "' + $line + '" | sudo tee -a ' + $poolPath + ' >/dev/null'
  }
  $reloadCmd = 'if sudo docker inspect -f "{{.State.Running}}" lb-1 2>/dev/null | grep -q true; then sudo docker exec lb-1 nginx -t && sudo docker exec lb-1 nginx -s reload; else echo "Nginx parado; pool atualizado sem reload."; fi'
  $remote = 'sudo touch ' + $poolPath + '; ' + ($appendCmds -join '; ') + '; ' + $reloadCmd
  Write-Host "A registar $AppIp em $LbName..."
  Invoke-VmSshChecked -ProjectId $ProjectId -Zone $Zone -Instance $LbName -Command $remote -SshUser $SshUser | Out-Null
  Write-Host "  OK: $AppName registado em $LbName e Nginx recarregado."
}

# ------------------------------------------------------------------
# 1. Criar (ou validar) a VM aplicacional
# ------------------------------------------------------------------
if (Test-InstanceExists -ProjectId $ProjectId -Zone $Zone -Name $AppName) {
  Write-Host "A VM '$AppName' ja existe. A garantir que esta RUNNING (nao recria)."
  Start-InstanceIfStopped -ProjectId $ProjectId -Zone $Zone -Name $AppName
}
else {
  Assert-Confirmed -Action "Criar nova VM aplicacional '$AppName' ($PrivateIp) no projeto $ProjectId" -Force:$Force

  Write-Host "A ler metadata de referencia de '$ReferenceAppName'..."
  $reference = Get-Instance -ProjectId $ProjectId -Zone $Zone -Name $ReferenceAppName
  $bucket = Get-InstanceMetadataValue -Instance $reference -Key 'ptir-artifact-bucket'
  $object = Get-InstanceMetadataValue -Instance $reference -Key 'ptir-artifact-object'
  $mongoHosts = Get-InstanceMetadataValue -Instance $reference -Key 'ptir-mongodb-hosts'
  $composeProject = Get-InstanceMetadataValue -Instance $reference -Key 'ptir-compose-project'
  $jwt = Get-InstanceMetadataValue -Instance $reference -Key 'ptir-jwt-secret'
  $token = Get-InstanceMetadataValue -Instance $reference -Key 'ptir-token-expiration'
  $salt = Get-InstanceMetadataValue -Instance $reference -Key 'ptir-salt-rounds'

  if ([string]::IsNullOrWhiteSpace($bucket) -or [string]::IsNullOrWhiteSpace($object)) {
    throw "A VM de referencia '$ReferenceAppName' nao tem metadata de artefacto. Corre primeiro o deploy (deploy-gcloud.ps1)."
  }
  if ([string]::IsNullOrWhiteSpace($composeProject)) { $composeProject = 'ptir' }

  $metaPairs = @(
    'ptir-role=app',
    "ptir-backend-bind-ip=$PrivateIp",
    "ptir-mongodb-hosts=$mongoHosts",
    "ptir-artifact-bucket=$bucket",
    "ptir-artifact-object=$object",
    "ptir-compose-project=$composeProject",
    "ptir-jwt-secret=$jwt",
    "ptir-token-expiration=$token",
    "ptir-salt-rounds=$salt"
  )

  Write-Host "A criar VM '$AppName' ($PrivateIp)..."
  Invoke-GCloud -Args @(
    'compute', 'instances', 'create', $AppName,
    "--project=$ProjectId", "--zone=$Zone",
    "--machine-type=$MachineType",
    "--network=$Network", "--subnet=$Subnet",
    "--private-network-ip=$PrivateIp",
    '--no-address',
    "--boot-disk-size=${BootDiskSizeGb}GB",
    '--tags=ptir-app',
    '--scopes=https://www.googleapis.com/auth/cloud-platform',
    "--image-family=$BaseImageFamily", "--image-project=$BaseImageProject",
    "--metadata=$($metaPairs -join ',')",
    "--metadata-from-file=startup-script=$startupScript"
  ) | Out-Null
  Write-Host "  OK: VM '$AppName' criada. O startup script vai instalar e arrancar a aplicacao."
}

# ------------------------------------------------------------------
# 2. Esperar que o backend fique disponivel dentro da VM
# ------------------------------------------------------------------
Write-Host 'A aguardar arranque do SSH na nova VM...'
Wait-VmSshReady -ProjectId $ProjectId -Zone $Zone -Instance $AppName -SshUser $SshUser -Attempts 30 -DelaySeconds 8 | Out-Null

Write-Host 'A aguardar que o backend responda a /api/health...'
$firstPort = $BackendPorts[0]
$healthCmd = "for i in \$(seq 1 40); do curl -fsS http://${PrivateIp}:${firstPort}/api/health >/dev/null 2>&1 && echo READY && exit 0; sleep 5; done; echo NOTREADY; exit 1"
$healthResult = Invoke-VmSshRaw -ProjectId $ProjectId -Zone $Zone -Instance $AppName -Command $healthCmd -SshUser $SshUser
if ($healthResult.ExitCode -ne 0) {
  Write-Warning "O backend de '$AppName' ainda nao respondeu a /api/health. Verifica os logs:"
  Write-Warning "  gcloud compute ssh $AppName --project=$ProjectId --zone=$Zone --tunnel-through-iap --command 'sudo tail -n 80 /var/log/ptir-startup.log'"
  throw "Backend de '$AppName' nao ficou disponivel a tempo."
}
Write-Host "  OK: backend de '$AppName' responde em :$firstPort/api/health."

# ------------------------------------------------------------------
# 3. Registar no(s) load balancer(s)
# ------------------------------------------------------------------
if ($SkipLbRegister) {
  Write-Host 'Registo no LB ignorado (-SkipLbRegister).'
}
else {
  foreach ($lb in $LbNames) {
    if (Test-InstanceExists -ProjectId $ProjectId -Zone $Zone -Name $lb) {
      Register-InLoadBalancer -LbName $lb -AppIp $PrivateIp -Ports $BackendPorts
    }
    else {
      Write-Warning "LB '$lb' nao existe; salto o registo nesse balanceador."
    }
  }
}

Write-Host ''
Write-Host 'create_app_server (GCloud) concluido.'
Write-Host "  VM       : $AppName ($PrivateIp)"
Write-Host "  Backends : $($BackendPorts -join ', ') no IP privado"
Write-Host "  LB(s)    : $($LbNames -join ', ')"
Write-Host 'Validar distribuicao a partir do cliente:'
Write-Host '  powershell -ExecutionPolicy Bypass -File .\scripts\test-load-distribution.ps1 -BaseUrl https://<IP-LB> -Requests 30 -MinimumDistinctInstances 2'
