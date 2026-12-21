param()

Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'

$projectRoot = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
$composeFiles = @(
  (Join-Path $projectRoot 'docker-compose.networks.yml')
  (Join-Path $projectRoot 'docker-compose.database.yml')
  (Join-Path $projectRoot 'docker-compose.backends.yml')
  (Join-Path $projectRoot 'docker-compose.load-balancers.yml')
)

function Invoke-DockerCompose {
  param(
    [Parameter(Mandatory = $true)]
    [string[]]$Arguments
  )

  Push-Location $projectRoot
  try {
    $dockerArgs = @('compose')
    foreach ($file in $composeFiles) {
      $dockerArgs += @('-f', $file)
    }
    $dockerArgs += $Arguments

    $output = & docker @dockerArgs 2>&1
    $exitCode = $LASTEXITCODE
  }
  finally {
    Pop-Location
  }

  if ($exitCode -ne 0) {
    throw "Falha ao executar 'docker $($dockerArgs -join ' ')'.`n$($output -join [Environment]::NewLine)"
  }

  return @($output)
}

function Get-ServiceContainerId {
  param(
    [Parameter(Mandatory = $true)]
    [string]$ServiceName
  )

  $containerId = Invoke-DockerCompose -Arguments @('ps', '-a', '-q', $ServiceName)
  $value = ($containerId | Out-String).Trim()

  if ([string]::IsNullOrWhiteSpace($value)) {
    throw "O servico '$ServiceName' nao existe no ambiente Compose. Arranca primeiro a stack com 'powershell -ExecutionPolicy Bypass -File .\scripts\compose-local.ps1 up -Detach'."
  }

  return $value
}

function Get-ContainerPorts {
  param(
    [Parameter(Mandatory = $true)]
    [string]$ContainerId
  )

  $ports = & docker inspect $ContainerId --format '{{json .NetworkSettings.Ports}}' 2>&1
  if ($LASTEXITCODE -ne 0) {
    throw "Nao foi possivel inspecionar as portas do container '$ContainerId'."
  }

  return (($ports | Out-String).Trim() | ConvertFrom-Json)
}

function Get-ContainerNetworks {
  param(
    [Parameter(Mandatory = $true)]
    [string]$ContainerId
  )

  $networks = & docker inspect $ContainerId --format '{{json .NetworkSettings.Networks}}' 2>&1
  if ($LASTEXITCODE -ne 0) {
    throw "Nao foi possivel inspecionar as redes do container '$ContainerId'."
  }

  return (($networks | Out-String).Trim() | ConvertFrom-Json)
}

function Get-ComposeNetworkName {
  param(
    [Parameter(Mandatory = $true)]
    [string]$ServiceName,
    [Parameter(Mandatory = $true)]
    [string]$ShortName
  )

  $containerId = Get-ServiceContainerId -ServiceName $ServiceName
  $networks = Get-ContainerNetworks -ContainerId $containerId
  $match = @($networks.PSObject.Properties.Name | Where-Object { $_ -match "_${ShortName}$" }) | Select-Object -First 1

  if (-not $match) {
    throw "Nao foi encontrada a network Docker correspondente a '$ShortName'."
  }

  return [string]$match
}

function Test-NetworkInternal {
  param(
    [Parameter(Mandatory = $true)]
    [string]$NetworkName
  )

  $internal = & docker network inspect $NetworkName --format '{{.Internal}}' 2>&1
  if ($LASTEXITCODE -ne 0) {
    throw "Nao foi possivel inspecionar a network '$NetworkName'."
  }

  return (($internal | Out-String).Trim() -eq 'true')
}

function Assert-PortBinding {
  param(
    [Parameter(Mandatory = $true)]
    [object]$Ports,
    [Parameter(Mandatory = $true)]
    [string]$ContainerLabel,
    [Parameter(Mandatory = $true)]
    [string]$ContainerPort,
    [Parameter(Mandatory = $true)]
    [string]$HostPort
  )

  $binding = $Ports.$ContainerPort
  if (-not $binding) {
    throw "$ContainerLabel nao tem a porta $ContainerPort publicada."
  }

  $firstBinding = @($binding) | Select-Object -First 1

  if ($firstBinding.HostIp -ne '127.0.0.1' -or $firstBinding.HostPort -ne $HostPort) {
    throw "$ContainerLabel publica $ContainerPort de forma inesperada: HostIp=$($firstBinding.HostIp) HostPort=$($firstBinding.HostPort)"
  }
}

function Assert-NoPublishedPorts {
  param(
    [Parameter(Mandatory = $true)]
    [object]$Ports,
    [Parameter(Mandatory = $true)]
    [string]$ContainerLabel
  )

  foreach ($property in $Ports.PSObject.Properties) {
    if ($null -ne $property.Value) {
      throw "$ContainerLabel expoe a porta $($property.Name) no host, o que viola SEC.02."
    }
  }
}

$loadBalancers = @(
  [pscustomobject]@{ Service = 'lb-1'; RequiredPorts = @(@('80/tcp', '80'), @('443/tcp', '443')); MustHaveInternalNet = $true },
  [pscustomobject]@{ Service = 'lb-2'; RequiredPorts = @(@('80/tcp', '8080'), @('443/tcp', '8443')); MustHaveInternalNet = $true }
)

$privateServices = @(
  'backend-1',
  'backend-2',
  'mongo-primary',
  'mongo-backup',
  'mongo-arbiter',
  'mongo-init'
)

Write-Host 'A validar a network interna...'
$internalNetwork = Get-ComposeNetworkName -ServiceName 'lb-1' -ShortName 'internal_net'

if (-not (Test-NetworkInternal -NetworkName $internalNetwork)) {
  throw "A network '$internalNetwork' nao esta marcada como internal."
}

Write-Host "Network interna confirmada: $internalNetwork"

foreach ($lb in $loadBalancers) {
  Write-Host "A validar exposicao do servico $($lb.Service)..."
  $containerId = Get-ServiceContainerId -ServiceName $lb.Service
  $ports = Get-ContainerPorts -ContainerId $containerId
  $networks = Get-ContainerNetworks -ContainerId $containerId

  foreach ($portBinding in $lb.RequiredPorts) {
    Assert-PortBinding -Ports $ports -ContainerLabel $lb.Service -ContainerPort $portBinding[0] -HostPort $portBinding[1]
  }

  if (-not ($networks.PSObject.Properties.Name -contains $internalNetwork)) {
    throw "$($lb.Service) nao esta ligado a '$internalNetwork'."
  }

  Write-Host "  OK: apenas as portas esperadas estao publicadas em loopback."
}

foreach ($service in $privateServices) {
  Write-Host "A validar isolamento do servico $service..."
  $containerId = Get-ServiceContainerId -ServiceName $service
  $ports = Get-ContainerPorts -ContainerId $containerId
  $networks = Get-ContainerNetworks -ContainerId $containerId

  Assert-NoPublishedPorts -Ports $ports -ContainerLabel $service

  if (-not ($networks.PSObject.Properties.Name -contains $internalNetwork)) {
    throw "$service nao esta ligado a '$internalNetwork'."
  }

  Write-Host '  OK: sem portas publicadas no host.'
}

Write-Host ''
Write-Host 'SEC.02 validado com sucesso: apenas os load balancers publicam portas no host.'
