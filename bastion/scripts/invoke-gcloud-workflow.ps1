[CmdletBinding(SupportsShouldProcess = $true)]
param(
  [Parameter(Mandatory = $true)]
  [ValidateSet('validate-cli', 'networking', 'create-vms', 'deploy', 'full-deploy', 'harden-private-vms', 'configure-bastion', 'test-networking', 'test-bastion')]
  [string]$Workflow,

  [Parameter(Mandatory = $true)]
  [string]$ProjectId,

  [Parameter(Mandatory = $true)]
  [string]$Zone,

  [string]$Region = '',
  [string]$BucketName = '',
  [string]$Network = 'default',
  [string]$Subnet = 'default',
  [string]$SubnetCidr = '10.154.0.0/20',

  [string]$BastionPrivateIp = '10.154.0.20',
  [string]$LbPrivateIp = '10.154.0.21',
  [string]$App1PrivateIp = '10.154.0.22',
  [string]$App2PrivateIp = '10.154.0.23',
  [string]$DbPrivateIp = '10.154.0.24',
  [string[]]$BastionAdminSourceRanges = @('0.0.0.0/0'),

  [string]$PublicDomain = '',
  [string]$LbPublicAddress = '',
  [string]$SshUser = '',
  [string]$BaseImage = '',
  [string]$BaseImageFamily = 'ubuntu-2204-lts',
  [string]$BaseImageProject = 'ubuntu-os-cloud',
  [string]$MachineType = 'e2-medium',
  [int]$BootDiskSizeGb = 20,

  [switch]$StrictConfig,
  [switch]$SkipPreflight,
  [switch]$SkipBastion,
  [switch]$SkipNetworkSetup,
  [switch]$SkipIpRangeValidation,
  [switch]$NoUpdateExisting,
  [switch]$RecreateVms,
  [switch]$SkipReset,
  [switch]$FirewallOnly,
  [switch]$SkipRuntimeProbes,
  [switch]$SkipSshProbe
)

Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'
if (Get-Variable -Name PSNativeCommandUseErrorActionPreference -ErrorAction SilentlyContinue) {
  $PSNativeCommandUseErrorActionPreference = $false
}

$scriptRoot = $PSScriptRoot

function Resolve-RegionFromZone {
  param([Parameter(Mandatory = $true)][string]$Value)

  if ($Value -match '^(.*)-[a-z]$') {
    return $Matches[1]
  }

  throw "Nao foi possivel inferir a regiao a partir da zone '$Value'. Define -Region."
}

function Get-ScriptPath {
  param([Parameter(Mandatory = $true)][string]$Name)

  $path = Join-Path $scriptRoot $Name
  if (-not (Test-Path $path)) {
    throw "Script operacional nao encontrado: $path"
  }

  return $path
}

function Require-Value {
  param(
    [Parameter(Mandatory = $true)][string]$Name,
    [string]$Value
  )

  if ([string]::IsNullOrWhiteSpace($Value)) {
    throw "O workflow '$Workflow' requer -$Name."
  }
}

function Invoke-WorkflowScript {
  param(
    [Parameter(Mandatory = $true)][string]$ScriptName,
    [Parameter(Mandatory = $true)][hashtable]$Arguments
  )

  $path = Get-ScriptPath -Name $ScriptName
  Write-Host "[US-00 OPS.02] $ScriptName"
  & $path @Arguments
}

function Invoke-GCloudPreflight {
  if ($SkipPreflight -and $Workflow -ne 'validate-cli') {
    Write-Host '[US-00 OPS.02] Preflight gcloud ignorado por parametro -SkipPreflight.'
    return
  }

  $args = @{
    ExpectedProjectId = $ProjectId
  }

  if ($StrictConfig) {
    $expectedRegion = $Region
    if ([string]::IsNullOrWhiteSpace($expectedRegion)) {
      $expectedRegion = Resolve-RegionFromZone -Value $Zone
    }

    $args.ExpectedRegion = $expectedRegion
    $args.ExpectedZone = $Zone
  }

  $previousWhatIfPreference = $WhatIfPreference
  $WhatIfPreference = $false
  try {
    Invoke-WorkflowScript -ScriptName 'test-gcloud-cli.ps1' -Arguments $args
  }
  finally {
    $WhatIfPreference = $previousWhatIfPreference
  }
}

function New-CommonCloudArgs {
  return @{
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
  }
}

Invoke-GCloudPreflight

switch ($Workflow) {
  'validate-cli' {
    Write-Host '[US-00 OPS.02] Workflow validate-cli concluido.'
  }

  'networking' {
    $args = New-CommonCloudArgs
    $args.WhatIf = $WhatIfPreference

    if ($SkipBastion) { $args.SkipBastion = $true }
    if ($SkipNetworkSetup) { $args.SkipNetworkSetup = $true }
    if ($SkipIpRangeValidation) { $args.SkipIpRangeValidation = $true }
    if ($NoUpdateExisting) { $args.NoUpdateExisting = $true }

    Invoke-WorkflowScript -ScriptName 'configure-gcloud-networking-firewall.ps1' -Arguments $args
  }

  'create-vms' {
    $args = New-CommonCloudArgs
    $args.MachineType = $MachineType
    $args.BaseImage = $BaseImage
    $args.BaseImageFamily = $BaseImageFamily
    $args.BaseImageProject = $BaseImageProject
    $args.BootDiskSizeGb = $BootDiskSizeGb
    $args.LbPublicAddress = $LbPublicAddress
    $args.EnsureFirewall = $true
    $args.WhatIf = $WhatIfPreference

    if ($RecreateVms) { $args.Recreate = $true }
    if ($SkipBastion) { $args.SkipBastion = $true }

    Invoke-WorkflowScript -ScriptName 'gcloud-create-vms.ps1' -Arguments $args
  }

  'deploy' {
    Require-Value -Name 'BucketName' -Value $BucketName

    $args = New-CommonCloudArgs
    $args.BucketName = $BucketName
    $args.BaseImage = $BaseImage
    $args.BaseImageFamily = $BaseImageFamily
    $args.BaseImageProject = $BaseImageProject
    $args.MachineType = $MachineType
    $args.BootDiskSizeGb = $BootDiskSizeGb
    $args.PublicDomain = $PublicDomain
    $args.LbPublicAddress = $LbPublicAddress
    $args.EnsureFirewall = $true
    $args.WhatIf = $WhatIfPreference

    if ($SkipBastion) { $args.SkipBastion = $true }
    if ($SkipReset) { $args.SkipReset = $true }

    Invoke-WorkflowScript -ScriptName 'deploy-gcloud.ps1' -Arguments $args
  }

  'full-deploy' {
    Require-Value -Name 'BucketName' -Value $BucketName

    $args = New-CommonCloudArgs
    $args.BucketName = $BucketName
    $args.BaseImage = $BaseImage
    $args.BaseImageFamily = $BaseImageFamily
    $args.BaseImageProject = $BaseImageProject
    $args.MachineType = $MachineType
    $args.BootDiskSizeGb = $BootDiskSizeGb
    $args.PublicDomain = $PublicDomain
    $args.LbPublicAddress = $LbPublicAddress
    $args.CreateVms = $true
    $args.EnsureFirewall = $true
    $args.WhatIf = $WhatIfPreference

    if ($RecreateVms) { $args.RecreateVms = $true }
    if ($SkipBastion) { $args.SkipBastion = $true }
    if ($SkipReset) { $args.SkipReset = $true }

    Invoke-WorkflowScript -ScriptName 'deploy-gcloud.ps1' -Arguments $args
  }

  'harden-private-vms' {
    $args = @{
      ProjectId = $ProjectId
      Zone = $Zone
      WhatIf = $WhatIfPreference
    }

    Invoke-WorkflowScript -ScriptName 'remove-gcloud-public-ips.ps1' -Arguments $args
  }

  'configure-bastion' {
    Require-Value -Name 'SshUser' -Value $SshUser

    $args = @{
      ProjectId = $ProjectId
      Zone = $Zone
      SshUser = $SshUser
    }

    Invoke-WorkflowScript -ScriptName 'configure-bastion-ssh-keys.ps1' -Arguments $args
  }

  'test-networking' {
    $args = @{
      ProjectId = $ProjectId
      Zone = $Zone
      LbPrivateIp = $LbPrivateIp
      AppPrivateIps = @($App1PrivateIp, $App2PrivateIp)
      DbPrivateIp = $DbPrivateIp
    }

    if ($FirewallOnly) { $args.FirewallOnly = $true }
    if ($SkipRuntimeProbes) { $args.SkipRuntimeProbes = $true }
    if (-not [string]::IsNullOrWhiteSpace($SshUser)) { $args.SshUser = $SshUser }

    Invoke-WorkflowScript -ScriptName 'test-vm-communication-restrictions.ps1' -Arguments $args
  }

  'test-bastion' {
    $args = @{
      ProjectId = $ProjectId
      Zone = $Zone
    }

    if (-not [string]::IsNullOrWhiteSpace($SshUser)) {
      $args.SshUser = $SshUser
    }

    if ($SkipSshProbe -or [string]::IsNullOrWhiteSpace($SshUser)) {
      $args.SkipSshProbe = $true
    }

    Invoke-WorkflowScript -ScriptName 'test-bastion-access.ps1' -Arguments $args
  }
}

Write-Host "[US-00 OPS.02] Workflow '$Workflow' concluido."
