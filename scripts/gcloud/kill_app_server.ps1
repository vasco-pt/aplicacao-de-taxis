<#
.SYNOPSIS
  Enunciado: kill_app_server (versao Google Cloud).
  Termina um servidor aplicacional cloud para demonstrar que o load balancer
  continua a responder a partir das restantes instancias.

.DESCRIPTION
  Modos (parametro -Mode):
   - StopVm        (por omissao) Para a VM com 'gcloud compute instances stop'.
                   Dados preservados; basta 'start' para repor.
   - StopContainers Para apenas backend-1/backend-2 dentro da VM (VM continua viva).
   - DeleteVm      Apaga a VM (apenas com -Force; destrutivo).

  Opcionalmente remove as entradas do servidor do backend_pool.dynamic.conf dos
  LBs (-Deregister), deixando a pool limpa. Sem -Deregister, o Nginx continua a
  responder via 'proxy_next_upstream' usando as instancias saudaveis.

.EXAMPLE
  powershell -ExecutionPolicy Bypass -File .\scripts\gcloud\kill_app_server.ps1 `
    -ProjectId o-teu-projeto-gcp -Zone europe-west2-b -AppName ptir-app-2-w2
#>
[CmdletBinding()]
param(
  [Parameter(Mandatory = $true)][string]$ProjectId,
  [Parameter(Mandatory = $true)][string]$Zone,
  [Parameter(Mandatory = $true)][string]$AppName,

  [ValidateSet('StopVm', 'StopContainers', 'DeleteVm')]
  [string]$Mode = 'StopVm',
  [string]$PrivateIp = '',
  [string[]]$LbNames = @('ptir-lb-1-w2'),
  [int[]]$BackendPorts = @(5001, 5002),
  [string]$SshUser = '',
  [switch]$Deregister,
  [switch]$Force
)

Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'
if (Get-Variable -Name PSNativeCommandUseErrorActionPreference -ErrorAction SilentlyContinue) {
  $PSNativeCommandUseErrorActionPreference = $false
}
. (Join-Path $PSScriptRoot '_gcloud_common.ps1')
Initialize-GCloud

$poolPath = '/opt/ptir-taxi-system/lb/nginx/backend_pool.dynamic.conf'

if (-not (Test-InstanceExists -ProjectId $ProjectId -Zone $Zone -Name $AppName)) {
  throw "A VM '$AppName' nao existe no projeto $ProjectId / zona $Zone."
}

# Descobrir o IP privado se nao foi passado (necessario para -Deregister)
if ([string]::IsNullOrWhiteSpace($PrivateIp)) {
  try {
    $instance = Get-Instance -ProjectId $ProjectId -Zone $Zone -Name $AppName
    $PrivateIp = Get-InstanceInternalIp -Instance $instance
  }
  catch {
    Write-Warning "Nao consegui descobrir o IP privado de '$AppName': $($_.Exception.Message)"
  }
}

if ($Deregister) {
  if ([string]::IsNullOrWhiteSpace($PrivateIp)) {
    Write-Warning 'Sem IP privado conhecido; nao e possivel remover do LB. A continuar sem desregistar.'
  }
  else {
    foreach ($lb in $LbNames) {
      if (Test-InstanceExists -ProjectId $ProjectId -Zone $Zone -Name $lb) {
        $remote = 'sudo sed -i "\#server ' + $PrivateIp + ':#d" ' + $poolPath + '; sudo docker exec lb-1 nginx -t && sudo docker exec lb-1 nginx -s reload'
        Write-Host "A remover $PrivateIp do pool de $lb..."
        Invoke-VmSshChecked -ProjectId $ProjectId -Zone $Zone -Instance $lb -Command $remote -SshUser $SshUser | Out-Null
        Write-Host "  OK: $AppName removido de $lb."
      }
    }
  }
}

switch ($Mode) {
  'StopContainers' {
    Assert-Confirmed -Action "Parar backend-1/backend-2 dentro de '$AppName' (VM fica viva)" -Force:$Force
    Write-Host "A parar containers backend em '$AppName'..."
    Invoke-VmSshChecked -ProjectId $ProjectId -Zone $Zone -Instance $AppName -Command 'sudo docker stop backend-1 backend-2' -SshUser $SshUser | Out-Null
    Write-Host "  OK: backends parados em '$AppName'. Repor com: sudo docker start backend-1 backend-2"
  }
  'DeleteVm' {
    if (-not $Force) {
      throw "Mode=DeleteVm e destrutivo (apaga a VM). Re-executa com -Force para confirmar."
    }
    Write-Host "A APAGAR a VM '$AppName'..."
    Invoke-GCloud -Args @('compute', 'instances', 'delete', $AppName, "--project=$ProjectId", "--zone=$Zone", '--quiet') | Out-Null
    Write-Host "  OK: VM '$AppName' apagada."
  }
  Default {
    Assert-Confirmed -Action "Parar a VM '$AppName' (gcloud compute instances stop)" -Force:$Force
    Write-Host "A parar a VM '$AppName'..."
    Invoke-GCloud -Args @('compute', 'instances', 'stop', $AppName, "--project=$ProjectId", "--zone=$Zone") | Out-Null
    Write-Host "  OK: VM '$AppName' parada. Repor com: gcloud compute instances start $AppName --project=$ProjectId --zone=$Zone"
  }
}

Write-Host ''
Write-Host 'kill_app_server (GCloud) concluido.'
Write-Host 'Mostrar que o LB continua a responder (repetir algumas vezes):'
Write-Host '  curl.exe -k https://<IP-LB>/api/health'
