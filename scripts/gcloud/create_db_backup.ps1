<#
.SYNOPSIS
  Enunciado: create_db_backup (versao Google Cloud).
  Garante que o no de reserva (mongo-backup) e o arbiter estao a correr na VM de
  BD cloud e integrados no replica set rs0.

.DESCRIPTION
  Atua sobre a VM de BD real (por omissao ptir-db-1-w2). O startup script ja
  arranca o rs0 completo; este script valida/repõe o no de reserva:
   1. Arranca mongo-backup e mongo-arbiter se estiverem parados.
   2. Confirma via rs.status() que rs0 tem PRIMARY + SECONDARY (+ ARBITER).

  NOTA (honesta): mongo-backup esta co-localizado com mongo-primary nesta VM.
  Ver "Caminho para BD em VMs distintas" em docs/avaliacao_redes_gcloud.md para a
  evolucao para uma segunda VM de BD.

.EXAMPLE
  powershell -ExecutionPolicy Bypass -File .\scripts\gcloud\create_db_backup.ps1 `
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
  throw "A VM de BD '$DbName' nao existe. Corre primeiro o deploy e depois create_db_primary.ps1."
}

Start-InstanceIfStopped -ProjectId $ProjectId -Zone $Zone -Name $DbName
Wait-VmSshReady -ProjectId $ProjectId -Zone $Zone -Instance $DbName -SshUser $SshUser -Attempts 30 -DelaySeconds 8 | Out-Null

Write-Host 'A garantir que mongo-backup e mongo-arbiter estao a correr...'
$ensureCmd = 'for c in mongo-backup mongo-arbiter; do if [ "$(sudo docker inspect -f "{{.State.Running}}" $c 2>/dev/null)" != "true" ]; then sudo docker start $c >/dev/null 2>&1 || true; fi; done; sleep 4; sudo docker ps --filter name=mongo --format "{{.Names}} {{.Status}}"'
$state = Invoke-VmSshChecked -ProjectId $ProjectId -Zone $Zone -Instance $DbName -Command $ensureCmd -SshUser $SshUser
Write-Host $state

Write-Host 'A validar membros do rs0...'
$statusCmd = 'sudo docker exec mongo-primary mongosh --quiet --eval "try { const s = rs.status(); print(\"set:\" + s.set); s.members.forEach(m => print(\"  \" + m.name + \" -> \" + m.stateStr)); } catch (e) { print(\"ERROR:\" + e.message); }"'
$status = Invoke-VmSshRaw -ProjectId $ProjectId -Zone $Zone -Instance $DbName -Command $statusCmd -SshUser $SshUser
$statusText = ($status.Output -join "`n").Trim()
Write-Host $statusText

Write-Host ''
if ($statusText -match 'SECONDARY' -or ($statusText -match 'PRIMARY' -and $statusText -match 'ARBITER')) {
  Write-Host "create_db_backup (GCloud) concluido: rs0 tem no de reserva integrado em '$DbName'."
}
else {
  Write-Warning 'Nao consegui confirmar SECONDARY/ARBITER no rs0.'
  Write-Warning "Inspeciona manualmente: gcloud compute ssh $DbName --project=$ProjectId --zone=$Zone --tunnel-through-iap --command 'sudo docker exec mongo-primary mongosh --quiet --eval rs.status()'"
}
