[CmdletBinding(SupportsShouldProcess = $true)]
param(
  [Parameter(Mandatory = $true)]
  [string]$ProjectId,

  [Parameter(Mandatory = $true)]
  [string]$Zone,

  [Parameter(Mandatory = $true)]
  [string]$BucketName,

  [string]$Region,
  [string]$Network = 'default',
  [string]$Subnet = 'default',
  [string]$SubnetCidr = '10.154.0.0/20',
  [string]$BaseImage = '',
  [string]$BaseImageFamily = 'ubuntu-2204-lts',
  [string]$BaseImageProject = 'ubuntu-os-cloud',
  [string]$MachineType = 'e2-medium',
  [int]$BootDiskSizeGb = 20,

  [string]$LbName = 'ptir-lb-1',
  [string]$BastionName = 'ptir-bastion',
  [string]$App1Name = 'ptir-app-1',
  [string]$App2Name = 'ptir-app-2',
  [string]$DbName = 'ptir-db-1',

  [string]$BastionPrivateIp = '10.154.0.20',
  [string]$LbPrivateIp = '10.154.0.21',
  [string]$App1PrivateIp = '10.154.0.22',
  [string]$App2PrivateIp = '10.154.0.23',
  [string]$DbPrivateIp = '10.154.0.24',
  [string[]]$BastionAdminSourceRanges = @('0.0.0.0/0'),

  [string]$ComposeProject = 'ptir',
  [string]$JwtSecret = 'dev-secret-change-in-production',
  [string]$TokenExpiration = '24h',
  [int]$SaltRounds = 10,
  [string]$PublicDomain = '',
  [string]$LbPublicAddress = '',

  [switch]$CreateVms,
  [switch]$RecreateVms,
  [switch]$EnsureFirewall,
  [switch]$SkipBastion,
  [switch]$SkipReset
)

Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'
if (Get-Variable -Name PSNativeCommandUseErrorActionPreference -ErrorAction SilentlyContinue) {
  $PSNativeCommandUseErrorActionPreference = $false
}
$script:GCloudCommand = (Get-Command 'gcloud.cmd' -ErrorAction SilentlyContinue).Source
if ([string]::IsNullOrWhiteSpace($script:GCloudCommand)) {
  $script:GCloudCommand = (Get-Command 'gcloud' -ErrorAction SilentlyContinue).Source
}

$projectRoot = (Resolve-Path (Join-Path (Join-Path $PSScriptRoot '..') '..')).Path
$startupScriptPath = Join-Path (Join-Path (Join-Path $projectRoot 'scripts') 'setup') 'gcloud-startup.sh'
$createVmsScript = Join-Path $PSScriptRoot 'gcloud-create-vms.ps1'
$artifactObject = "ptir-taxi-system-$(Get-Date -Format 'yyyyMMddHHmmss').tar.gz"
$artifactPath = Join-Path $env:TEMP $artifactObject

function Resolve-RegionFromZone {
  param([Parameter(Mandatory = $true)][string]$Value)

  if ($Value -match '^(.*)-[a-z]$') {
    return $Matches[1]
  }

  throw "Nao foi possivel inferir a regiao a partir da zone '$Value'."
}

function Require-Command {
  param([Parameter(Mandatory = $true)][string]$Name)

  if (-not (Get-Command $Name -ErrorAction SilentlyContinue)) {
    throw "O comando '$Name' nao esta disponivel no PATH."
  }
}

function Test-PublicDomain {
  param([string]$Value)

  if ([string]::IsNullOrWhiteSpace($Value)) {
    return
  }

  if ($Value -match '^\w+://|/|:') {
    throw "PublicDomain deve ser apenas o nome DNS, sem protocolo, porta ou caminho."
  }

  if ($Value -match '^\d{1,3}(\.\d{1,3}){3}$' -or $Value -match '^\[?[0-9a-fA-F]*:[0-9a-fA-F:]+\]?$') {
    throw "PublicDomain tem de ser um dominio textual publico, nao um endereco IP numerico."
  }
}

function Invoke-GCloud {
  param([Parameter(Mandatory = $true)][string[]]$Args)

  $previousErrorActionPreference = $ErrorActionPreference
  $ErrorActionPreference = 'Continue'
  try {
    $output = & $script:GCloudCommand @Args 2>&1
    $exitCode = $LASTEXITCODE
  }
  finally {
    $ErrorActionPreference = $previousErrorActionPreference
  }

  if ($exitCode -ne 0) {
    throw "Falha ao executar 'gcloud $($Args -join ' ')'.`n$($output -join [Environment]::NewLine)"
  }

  return @($output)
}

function Ensure-Bucket {
  $null = & $script:GCloudCommand storage buckets describe "gs://$BucketName" --project=$ProjectId 2>$null
  if ($LASTEXITCODE -eq 0) {
    Write-Host "Bucket ja existe: gs://$BucketName"
    return
  }

  if ($PSCmdlet.ShouldProcess("gs://$BucketName", 'Criar bucket para artefactos de deploy')) {
    Invoke-GCloud -Args @(
      'storage', 'buckets', 'create', "gs://$BucketName",
      "--project=$ProjectId",
      "--location=$Region",
      '--uniform-bucket-level-access'
    ) | Out-Null
  }
}

function New-Artifact {
  if (Test-Path $artifactPath) {
    Remove-Item -LiteralPath $artifactPath -Force
  }

  Write-Host "A criar artefacto local: $artifactPath"
  Push-Location $projectRoot
  try {
    & tar.exe `
      --exclude=.git `
      --exclude=app/backend/node_modules `
      --exclude=node_modules `
      --exclude=lb/nginx/certs `
      --exclude=coverage `
      --exclude='*.log' `
      -czf $artifactPath -C $projectRoot .

    if ($LASTEXITCODE -ne 0) {
      throw "tar terminou com codigo $LASTEXITCODE."
    }
  }
  finally {
    Pop-Location
  }
}

function Upload-Artifact {
  if ($PSCmdlet.ShouldProcess("gs://$BucketName/$artifactObject", 'Enviar artefacto para Cloud Storage')) {
    Invoke-GCloud -Args @(
      'storage', 'cp',
      $artifactPath,
      "gs://$BucketName/$artifactObject",
      "--project=$ProjectId"
    ) | Out-Null
  }

  # Mantém sempre um alias "latest" para os templates GCP referenciarem
  $latestObject = 'ptir-taxi-system-latest.tar.gz'
  if ($PSCmdlet.ShouldProcess("gs://$BucketName/$latestObject", 'Actualizar alias latest no Cloud Storage')) {
    Invoke-GCloud -Args @(
      'storage', 'cp',
      "gs://$BucketName/$artifactObject",
      "gs://$BucketName/$latestObject",
      "--project=$ProjectId"
    ) | Out-Null
    Write-Host "  Alias latest actualizado: gs://$BucketName/$latestObject"
  }
}

function Join-Metadata {
  param([Parameter(Mandatory = $true)][hashtable]$Values)

  $pairs = @()
  foreach ($key in ($Values.Keys | Sort-Object)) {
    $value = [string]$Values[$key]
    if ($value.Contains(',')) {
      throw "O valor de metadata '$key' contem virgula. Usa ';' como separador para listas."
    }
    $pairs += "$key=$value"
  }

  return ($pairs -join ',')
}

function Update-InstanceMetadata {
  param(
    [Parameter(Mandatory = $true)][string]$Name,
    [Parameter(Mandatory = $true)][hashtable]$Metadata
  )

  $metadata['ptir-artifact-bucket'] = $BucketName
  $metadata['ptir-artifact-object'] = $artifactObject
  $metadata['ptir-compose-project'] = $ComposeProject
  $metadata['ptir-jwt-secret'] = $JwtSecret
  $metadata['ptir-token-expiration'] = $TokenExpiration
  $metadata['ptir-salt-rounds'] = [string]$SaltRounds

  if ($PSCmdlet.ShouldProcess($Name, 'Atualizar metadata/startup script')) {
    Invoke-GCloud -Args @(
      'compute', 'instances', 'add-metadata', $Name,
      "--project=$ProjectId",
      "--zone=$Zone",
      "--metadata=$(Join-Metadata -Values $Metadata)",
      "--metadata-from-file=startup-script=$startupScriptPath"
    ) | Out-Null
  }
}

function Reset-Instance {
  param([Parameter(Mandatory = $true)][string]$Name)

  if ($SkipReset) {
    return
  }

  if ($PSCmdlet.ShouldProcess($Name, 'Reiniciar VM para executar startup script atualizado')) {
    Invoke-GCloud -Args @(
      'compute', 'instances', 'reset', $Name,
      "--project=$ProjectId",
      "--zone=$Zone",
      '--quiet'
    ) | Out-Null
  }
}

Require-Command gcloud
Require-Command tar.exe
Test-PublicDomain -Value $PublicDomain

if (-not $Region) {
  $Region = Resolve-RegionFromZone -Value $Zone
}

if (-not (Test-Path $startupScriptPath)) {
  throw "Startup script nao encontrado: $startupScriptPath"
}

if (-not (Test-Path $createVmsScript)) {
  throw "Script de criacao de VMs nao encontrado: $createVmsScript"
}

$mongodbHosts = "${DbPrivateIp}:27017;${DbPrivateIp}:27018"
$backendTargets = "${App1PrivateIp}:5001;${App1PrivateIp}:5002;${App2PrivateIp}:5001;${App2PrivateIp}:5002"

New-Artifact
Ensure-Bucket
Upload-Artifact

if ($CreateVms -or $RecreateVms -or $EnsureFirewall) {
  $createArgs = @{
    ProjectId = $ProjectId
    Zone = $Zone
    Region = $Region
    Network = $Network
    Subnet = $Subnet
    SubnetCidr = $SubnetCidr
    MachineType = $MachineType
    BaseImage = $BaseImage
    BaseImageFamily = $BaseImageFamily
    BaseImageProject = $BaseImageProject
    BootDiskSizeGb = $BootDiskSizeGb
    LbName = $LbName
    BastionName = $BastionName
    App1Name = $App1Name
    App2Name = $App2Name
    DbName = $DbName
    BastionPrivateIp = $BastionPrivateIp
    LbPrivateIp = $LbPrivateIp
    App1PrivateIp = $App1PrivateIp
    App2PrivateIp = $App2PrivateIp
    DbPrivateIp = $DbPrivateIp
    BastionAdminSourceRanges = $BastionAdminSourceRanges
    ArtifactBucket = $BucketName
    ArtifactObject = $artifactObject
    ComposeProject = $ComposeProject
    JwtSecret = $JwtSecret
    TokenExpiration = $TokenExpiration
    SaltRounds = $SaltRounds
    StartupScriptPath = $startupScriptPath
    PublicDomain = $PublicDomain
    LbPublicAddress = $LbPublicAddress
  }

  if ($RecreateVms) {
    $createArgs.Recreate = $true
  }

  if ($EnsureFirewall) {
    $createArgs.EnsureFirewall = $true
  }

  if ($SkipBastion) {
    $createArgs.SkipBastion = $true
  }

  & $createVmsScript @createArgs
}

if (-not $RecreateVms) {
  Update-InstanceMetadata -Name $DbName -Metadata @{
    'ptir-role' = 'db'
    'ptir-mongo-bind-ip' = $DbPrivateIp
    'ptir-mongo-replica-host' = $DbPrivateIp
  }

  Update-InstanceMetadata -Name $App1Name -Metadata @{
    'ptir-role' = 'app'
    'ptir-backend-bind-ip' = $App1PrivateIp
    'ptir-mongodb-hosts' = $mongodbHosts
  }

  Update-InstanceMetadata -Name $App2Name -Metadata @{
    'ptir-role' = 'app'
    'ptir-backend-bind-ip' = $App2PrivateIp
    'ptir-mongodb-hosts' = $mongodbHosts
  }

  Update-InstanceMetadata -Name $LbName -Metadata @{
    'ptir-role' = 'lb'
    'ptir-lb-bind-ip' = '0.0.0.0'
    'ptir-backend-targets' = $backendTargets
    'ptir-public-dns' = $PublicDomain
  }

  foreach ($name in @($DbName, $App1Name, $App2Name, $LbName)) {
    Reset-Instance -Name $name
  }
}
else {
  Write-Host 'VMs recriadas com a metadata de deploy atual. O startup script arranca no primeiro boot.'
}

Write-Host ''
Write-Host 'Deploy automatizado preparado.'
Write-Host "  Artefacto: gs://$BucketName/$artifactObject"
Write-Host "  DB hosts : $mongodbHosts"
Write-Host "  Backends : $backendTargets"
if (-not [string]::IsNullOrWhiteSpace($PublicDomain)) {
  Write-Host "  Dominio  : https://$PublicDomain"
}
Write-Host "  Reset VM : $(-not $SkipReset)"
