[CmdletBinding(SupportsShouldProcess = $true)]
param(
  [Parameter(Mandatory = $true)]
  [string]$ProjectId,

  [Parameter(Mandatory = $true)]
  [string]$Zone,

  [string]$Region,
  [string]$Network = 'default',
  [string]$Subnet = 'default',
  [string]$SubnetCidr = '10.154.0.0/20',
  [string]$MachineType = 'e2-medium',
  [string]$BaseImage = '',
  [string]$BaseImageFamily = 'ubuntu-2204-lts',
  [string]$BaseImageProject = 'ubuntu-os-cloud',
  [int]$BootDiskSizeGb = 20,
  [string]$ServiceAccount = '',
  [string[]]$Scopes = @('https://www.googleapis.com/auth/cloud-platform'),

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

  [string]$ArtifactBucket = '',
  [string]$ArtifactObject = '',
  [string]$ComposeProject = 'ptir',
  [string]$JwtSecret = 'dev-secret-change-in-production',
  [string]$TokenExpiration = '24h',
  [int]$SaltRounds = 10,
  [string]$PublicDomain = '',
  [string]$LbPublicAddress = '',
  [string]$StartupScriptPath = '',

  [switch]$Recreate,
  [switch]$EnsureFirewall,
  [switch]$SkipBastion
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

function Test-InstanceExists {
  param([Parameter(Mandatory = $true)][string]$Name)

  $previousErrorActionPreference = $ErrorActionPreference
  $ErrorActionPreference = 'Continue'
  try {
    $null = & $script:GCloudCommand compute instances describe $Name --project=$ProjectId --zone=$Zone --format='value(name)' 2>$null
    $exitCode = $LASTEXITCODE
  }
  finally {
    $ErrorActionPreference = $previousErrorActionPreference
  }

  return ($exitCode -eq 0)
}

function Get-ImageArgs {
  if (-not [string]::IsNullOrWhiteSpace($BaseImage)) {
    return @("--image=$BaseImage", "--image-project=$BaseImageProject")
  }

  if ([string]::IsNullOrWhiteSpace($BaseImageFamily)) {
    throw 'Define -BaseImage ou -BaseImageFamily.'
  }

  return @("--image-family=$BaseImageFamily", "--image-project=$BaseImageProject")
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

function New-Instance {
  param(
    [Parameter(Mandatory = $true)][string]$Name,
    [Parameter(Mandatory = $true)][string]$Role,
    [Parameter(Mandatory = $true)][string]$PrivateIp,
    [Parameter(Mandatory = $true)][string[]]$Tags,
    [Parameter(Mandatory = $true)][hashtable]$ExtraMetadata,
    [switch]$PublicIp,
    [string]$ExternalAddress = ''
  )

  $metadata = @{
    'ptir-role' = $Role
    'ptir-compose-project' = $ComposeProject
    'ptir-jwt-secret' = $JwtSecret
    'ptir-token-expiration' = $TokenExpiration
    'ptir-salt-rounds' = [string]$SaltRounds
  }

  if (-not [string]::IsNullOrWhiteSpace($ArtifactBucket)) {
    $metadata['ptir-artifact-bucket'] = $ArtifactBucket
  }

  if (-not [string]::IsNullOrWhiteSpace($ArtifactObject)) {
    $metadata['ptir-artifact-object'] = $ArtifactObject
  }

  foreach ($key in $ExtraMetadata.Keys) {
    $metadata[$key] = $ExtraMetadata[$key]
  }

  if ((Test-InstanceExists -Name $Name) -and $Recreate) {
    if ($PSCmdlet.ShouldProcess($Name, 'Apagar VM existente para recriacao declarativa')) {
      Invoke-GCloud -Args @(
        'compute', 'instances', 'delete', $Name,
        "--project=$ProjectId",
        "--zone=$Zone",
        '--quiet'
      ) | Out-Null
    }
  }

  if (Test-InstanceExists -Name $Name) {
    Write-Host "VM ja existe, sem recriar: $Name"
    return
  }

  $args = @(
    'compute', 'instances', 'create', $Name,
    "--project=$ProjectId",
    "--zone=$Zone",
    "--machine-type=$MachineType",
    "--network=$Network",
    "--subnet=$Subnet",
    "--private-network-ip=$PrivateIp",
    "--boot-disk-size=${BootDiskSizeGb}GB",
    "--tags=$($Tags -join ',')",
    "--scopes=$($Scopes -join ',')",
    "--metadata=$(Join-Metadata -Values $metadata)",
    "--metadata-from-file=startup-script=$StartupScriptPath"
  ) + (Get-ImageArgs)

  if (-not [string]::IsNullOrWhiteSpace($ServiceAccount)) {
    $args += "--service-account=$ServiceAccount"
  }

  if ($PublicIp -and -not [string]::IsNullOrWhiteSpace($ExternalAddress)) {
    $args += "--address=$ExternalAddress"
  }

  if (-not $PublicIp) {
    $args += '--no-address'
  }

  if ($PSCmdlet.ShouldProcess($Name, "Criar VM '$Role' a partir da imagem base")) {
    Invoke-GCloud -Args $args | Out-Null
  }
}

Require-Command gcloud
Test-PublicDomain -Value $PublicDomain

if (-not $Region) {
  $Region = Resolve-RegionFromZone -Value $Zone
}

if (-not $BastionAdminSourceRanges -or $BastionAdminSourceRanges.Count -eq 0) {
  throw 'Define pelo menos uma origem em -BastionAdminSourceRanges para SSH administrativo no bastion.'
}

if ([string]::IsNullOrWhiteSpace($StartupScriptPath)) {
  $repoRoot = (Resolve-Path (Join-Path (Join-Path $PSScriptRoot '..') '..')).Path
  $StartupScriptPath = Join-Path (Join-Path (Join-Path $repoRoot 'scripts') 'setup') 'gcloud-startup.sh'
}

if (-not (Test-Path $StartupScriptPath)) {
  throw "Startup script nao encontrado: $StartupScriptPath"
}

$mongodbHosts = "${DbPrivateIp}:27017;${DbPrivateIp}:27018"
$backendTargets = "${App1PrivateIp}:5001;${App1PrivateIp}:5002;${App2PrivateIp}:5001;${App2PrivateIp}:5002"

if ($EnsureFirewall) {
  $networkingScript = Join-Path $PSScriptRoot 'configure-gcloud-networking-firewall.ps1'
  if (-not (Test-Path $networkingScript)) {
    throw "Script de networking/firewall nao encontrado: $networkingScript"
  }

  $networkingArgs = @{
    ProjectId = $ProjectId
    Zone = $Zone
    Region = $Region
    Network = $Network
    Subnet = $Subnet
    SubnetCidr = $SubnetCidr
    BastionPrivateIp = $BastionPrivateIp
    LbPrivateIp = $LbPrivateIp
    App1PrivateIp = $App1PrivateIp
    App2PrivateIp = $App2PrivateIp
    DbPrivateIp = $DbPrivateIp
    BastionAdminSourceRanges = $BastionAdminSourceRanges
    WhatIf = $WhatIfPreference
  }

  if ($SkipBastion) {
    $networkingArgs.SkipBastion = $true
  }

  & $networkingScript @networkingArgs
  $EnsureFirewall = $false
}

if (-not $SkipBastion) {
  New-Instance -Name $BastionName -Role 'bastion' -PrivateIp $BastionPrivateIp -Tags @('ptir-bastion') -ExtraMetadata @{} -PublicIp
}

New-Instance -Name $DbName -Role 'db' -PrivateIp $DbPrivateIp -Tags @('ptir-db') -ExtraMetadata @{
  'ptir-mongo-bind-ip' = $DbPrivateIp
  'ptir-mongo-replica-host' = $DbPrivateIp
}

New-Instance -Name $App1Name -Role 'app' -PrivateIp $App1PrivateIp -Tags @('ptir-app') -ExtraMetadata @{
  'ptir-backend-bind-ip' = $App1PrivateIp
  'ptir-mongodb-hosts' = $mongodbHosts
}

New-Instance -Name $App2Name -Role 'app' -PrivateIp $App2PrivateIp -Tags @('ptir-app') -ExtraMetadata @{
  'ptir-backend-bind-ip' = $App2PrivateIp
  'ptir-mongodb-hosts' = $mongodbHosts
}

New-Instance -Name $LbName -Role 'lb' -PrivateIp $LbPrivateIp -Tags @('ptir-lb') -ExtraMetadata @{
  'ptir-lb-bind-ip' = '0.0.0.0'
  'ptir-backend-targets' = $backendTargets
  'ptir-public-dns' = $PublicDomain
} -PublicIp -ExternalAddress $LbPublicAddress

Write-Host ''
Write-Host 'VMs declaradas:'
if (-not $SkipBastion) {
  Write-Host "  BASTION: $BastionName ($BastionPrivateIp)"
}
Write-Host "  LB : $LbName  ($LbPrivateIp)"
Write-Host "  APP: $App1Name ($App1PrivateIp), $App2Name ($App2PrivateIp)"
Write-Host "  DB : $DbName  ($DbPrivateIp)"
Write-Host "  IP publico permitido para entrada HTTP/HTTPS: $LbName"
if (-not $SkipBastion) {
  Write-Host "  SSH administrativo permitido apenas via bastion: $BastionName"
}
Write-Host "  Regiao inferida: $Region"
