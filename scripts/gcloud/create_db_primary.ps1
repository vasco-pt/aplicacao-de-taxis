<#
.SYNOPSIS
  Enunciado: create_db_primary (versao Google Cloud).
  Garante que a VM de base de dados cloud esta a correr e que o no primario do
  MongoDB (rs0) esta disponivel e gravavel.

.DESCRIPTION
  Atua sobre a VM de BD real (por omissao ptir-db-1-w2):
   1. Arranca a VM se estiver parada.
   2. Garante que o container mongo-primary esta a correr (docker start se preciso).
   3. Valida via mongosh que o no responde e e writable primary.

  NOTA DE ARQUITETURA (honesta): no estado atual, primary + backup + arbiter do
  rs0 correm como containers DENTRO desta unica VM (ligados ao IP privado dela).
  Isto demonstra failover ao nivel de processo/container em cloud. Para
  redundancia ao nivel de VM (primary e backup em VMs distintas), ver a seccao
  "Caminho para BD em VMs distintas" em docs/avaliacao_redes_gcloud.md.

.EXAMPLE
  powershell -ExecutionPolicy Bypass -File .\scripts\gcloud\create_db_primary.ps1 `
    -ProjectId o-teu-projeto-gcp -Zone europe-west2-b
#>
[CmdletBinding()]
param(
  [Parameter(Mandatory = $true)][string]$ProjectId,
  [Parameter(Mandatory = $true)][string]$Zone,
  [string]$DbName = 'ptir-db-1-w2',
  [string]$SshUser = ''
)

Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'
if (Get-Variable -Name PSNativeCommandUseErrorActionPreference -ErrorAction SilentlyContinue) {
  $PSNativeCommandUseErrorActionPreference = $false
}
. (Join-Path $PSScriptRoot '_gcloud_common.ps1')
Initialize-GCloud

if (-not (Test-InstanceExists -ProjectId $ProjectId -Zone $Zone -Name $DbName)) {
  throw "A VM de BD '$DbName' nao existe. Corre primeiro o deploy: bastion\scripts\deploy-gcloud.ps1 -CreateVms ..."
}

Start-InstanceIfStopped -ProjectId $ProjectId -Zone $Zone -Name $DbName
Wait-VmSshReady -ProjectId $ProjectId -Zone $Zone -Instance $DbName -SshUser $SshUser -Attempts 30 -DelaySeconds 8 | Out-Null

Write-Host 'A garantir que o container mongo-primary esta a correr...'
$ensureCmd = 'if [ "$(sudo docker inspect -f "{{.State.Running}}" mongo-primary 2>/dev/null)" != "true" ]; then sudo docker start mongo-primary >/dev/null 2>&1 || true; fi; sleep 3; sudo docker ps --filter name=mongo --format "{{.Names}} {{.Status}}"'
$state = Invoke-VmSshChecked -ProjectId $ProjectId -Zone $Zone -Instance $DbName -Command $ensureCmd -SshUser $SshUser
Write-Host $state

Write-Host 'A validar o no primario do rs0...'
$checkCmd = 'sudo docker exec mongo-primary mongosh --quiet --eval "try { const h = db.hello(); print(h.isWritablePrimary ? \"PRIMARY_OK\" : (h.secondary ? \"SECONDARY\" : \"NO_PRIMARY\")); } catch (e) { print(\"ERROR:\" + e.message); }"'
$check = Invoke-VmSshRaw -ProjectId $ProjectId -Zone $Zone -Instance $DbName -Command $checkCmd -SshUser $SshUser
$checkText = ($check.Output -join "`n").Trim()
Write-Host "  mongo-primary: $checkText"

Write-Host ''
if ($checkText -match 'PRIMARY_OK') {
  Write-Host "create_db_primary (GCloud) concluido: '$DbName' tem um no primario gravavel."
}
else {
  Write-Warning "O no primario ainda nao esta gravavel ('$checkText')."
  Write-Warning "Se a VM acabou de arrancar, espera ~1 min e volta a correr. Para o conjunto completo do rs0 corre depois: create_db_backup.ps1."
}
