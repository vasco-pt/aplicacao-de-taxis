<#
.SYNOPSIS
  Enunciado: kill_lb_primary (versao Google Cloud).
  Simula a falha do load balancer principal (LB1) cloud.

.DESCRIPTION
  Por omissao (-Mode StopContainer) para apenas o processo Nginx ('docker stop lb-1')
  dentro da VM, SEM desligar a maquina virtual -- exatamente o cenario descrito no
  enunciado. Alternativamente (-Mode StopVm) para a VM inteira.

  Depois desta falha, a entrada publica fica indisponivel ate promover o LB2 com
  promote_lb_backup.ps1 (que reatribui o IP publico estatico a LB2).

.EXAMPLE
  powershell -ExecutionPolicy Bypass -File .\scripts\gcloud\kill_lb_primary.ps1 `
    -ProjectId o-teu-projeto-gcp -Zone europe-west2-b -Force
#>
[CmdletBinding()]
param(
  [Parameter(Mandatory = $true)][string]$ProjectId,
  [Parameter(Mandatory = $true)][string]$Zone,
  [string]$LbName = 'ptir-lb-1-w2',
  [ValidateSet('StopContainer', 'StopVm')]
  [string]$Mode = 'StopContainer',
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

if (-not (Test-InstanceExists -ProjectId $ProjectId -Zone $Zone -Name $LbName)) {
  throw "A VM de LB '$LbName' nao existe no projeto $ProjectId / zona $Zone."
}

if ($Mode -eq 'StopVm') {
  Assert-Confirmed -Action "Parar TODA a VM de LB '$LbName'" -Force:$Force
  Write-Host "A parar a VM '$LbName'..."
  Invoke-GCloud -Args @('compute', 'instances', 'stop', $LbName, "--project=$ProjectId", "--zone=$Zone") | Out-Null
  Write-Host "  OK: VM '$LbName' parada."
}
else {
  Assert-Confirmed -Action "Parar o Nginx 'lb-1' dentro de '$LbName' (VM continua viva)" -Force:$Force
  Write-Host "A parar o container Nginx 'lb-1' em '$LbName'..."
  Invoke-VmSshChecked -ProjectId $ProjectId -Zone $Zone -Instance $LbName -Command 'sudo docker stop lb-1' -SshUser $SshUser | Out-Null
  Write-Host "  OK: Nginx parado em '$LbName' (VM continua a correr)."
}

Write-Host ''
Write-Host 'kill_lb_primary (GCloud) concluido.'
Write-Host 'A entrada publica esta agora indisponivel. Promove o LB2:'
Write-Host "  powershell -ExecutionPolicy Bypass -File .\scripts\gcloud\promote_lb_backup.ps1 -ProjectId $ProjectId -Zone $Zone"
