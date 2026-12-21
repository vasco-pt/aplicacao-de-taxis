[CmdletBinding(SupportsShouldProcess = $true)]
param(
  [Parameter(Mandatory = $true)]
  [string]$ProjectId,

  [Parameter(Mandatory = $true)]
  [string]$Zone,

  [string[]]$PrivateInstanceNames = @('ptir-app-1', 'ptir-app-2', 'ptir-db-1'),
  [string]$NetworkInterface = 'nic0'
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

function Require-Command {
  param([Parameter(Mandatory = $true)][string]$Name)

  if (-not (Get-Command $Name -ErrorAction SilentlyContinue)) {
    throw "O comando '$Name' nao esta disponivel no PATH."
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

function Get-AccessConfigNames {
  param([Parameter(Mandatory = $true)][string]$Name)

  $output = Invoke-GCloud -Args @(
    'compute', 'instances', 'describe', $Name,
    "--project=$ProjectId",
    "--zone=$Zone",
    "--format=value(networkInterfaces[0].accessConfigs[].name)"
  )

  return @(
    $output |
      ForEach-Object { [string]$_ } |
      Where-Object { -not [string]::IsNullOrWhiteSpace($_) -and -not $_.StartsWith('WARNING:') }
  )
}

Require-Command gcloud

foreach ($instanceName in $PrivateInstanceNames) {
  $accessConfigNames = @(Get-AccessConfigNames -Name $instanceName)

  if ($accessConfigNames.Count -eq 0) {
    Write-Host "Sem IP publico: $instanceName"
    continue
  }

  foreach ($accessConfigName in $accessConfigNames) {
    if ($PSCmdlet.ShouldProcess($instanceName, "Remover access config '$accessConfigName' da interface '$NetworkInterface'")) {
      Invoke-GCloud -Args @(
        'compute', 'instances', 'delete-access-config', $instanceName,
        "--project=$ProjectId",
        "--zone=$Zone",
        "--access-config-name=$accessConfigName",
        "--network-interface=$NetworkInterface"
      ) | Out-Null
    }

    Write-Host "IP publico removido: $instanceName ($accessConfigName)"
  }
}

Write-Host ''
Write-Host 'Validacao recomendada:'
Write-Host "gcloud compute instances list --project=$ProjectId --filter=`"name~ptir-`" --format=`"table(name,zone,status,INTERNAL_IP,EXTERNAL_IP)`""
