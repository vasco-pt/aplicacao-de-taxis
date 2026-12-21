[CmdletBinding(SupportsShouldProcess = $true)]
param(
  [Parameter(Mandatory = $true)]
  [string]$ProjectId,

  [string]$Zone = '',
  [string]$Region = '',
  [string]$Network = 'default',
  [string]$Subnet = 'default',
  [string]$SubnetCidr = '10.154.0.0/20',
  [string]$CloudRouterName = 'ptir-router',
  [string]$CloudNatName = 'ptir-nat',

  [string]$BastionPrivateIp = '10.154.0.20',
  [string]$LbPrivateIp = '10.154.0.21',
  [string]$App1PrivateIp = '10.154.0.22',
  [string]$App2PrivateIp = '10.154.0.23',
  [string]$DbPrivateIp = '10.154.0.24',
  [string[]]$BastionAdminSourceRanges = @('0.0.0.0/0'),

  [switch]$SkipNetworkSetup,
  [switch]$SkipCloudNat,
  [switch]$SkipIpRangeValidation,
  [switch]$SkipBastion,
  [switch]$NoUpdateExisting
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

  throw "Nao foi possivel inferir a regiao a partir da zone '$Value'. Define -Region."
}

function Require-GCloud {
  if ([string]::IsNullOrWhiteSpace($script:GCloudCommand)) {
    throw "O comando 'gcloud' nao esta disponivel no PATH."
  }
}

function Invoke-GCloudRaw {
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

  return [pscustomobject]@{
    ExitCode = $exitCode
    Output = @($output)
  }
}

function Invoke-GCloud {
  param([Parameter(Mandatory = $true)][string[]]$Args)

  $result = Invoke-GCloudRaw -Args $Args
  if ($result.ExitCode -ne 0) {
    throw "Falha ao executar 'gcloud $($Args -join ' ')'.`n$($result.Output -join [Environment]::NewLine)"
  }

  return @($result.Output)
}

function Get-GCloudJsonOrNull {
  param([Parameter(Mandatory = $true)][string[]]$Args)

  $result = Invoke-GCloudRaw -Args ($Args + @('--format=json'))
  if ($result.ExitCode -ne 0) {
    return $null
  }

  $text = ($result.Output | Out-String).Trim()
  if ([string]::IsNullOrWhiteSpace($text)) {
    return $null
  }

  return ($text | ConvertFrom-Json)
}

function Add-ListArg {
  param(
    [Parameter(Mandatory = $true)][System.Collections.Generic.List[string]]$Args,
    [Parameter(Mandatory = $true)][string]$Name,
    [string[]]$Values
  )

  if ($Values -and $Values.Count -gt 0) {
    $Args.Add("--$Name=$($Values -join ',')") | Out-Null
  }
}

function ConvertTo-IPv4Number {
  param([Parameter(Mandatory = $true)][string]$IpAddress)

  $bytes = [System.Net.IPAddress]::Parse($IpAddress).GetAddressBytes()
  if ($bytes.Count -ne 4) {
    throw "Endereco IPv4 invalido: $IpAddress"
  }

  [array]::Reverse($bytes)
  return [BitConverter]::ToUInt32($bytes, 0)
}

function Test-IPv4InCidr {
  param(
    [Parameter(Mandatory = $true)][string]$IpAddress,
    [Parameter(Mandatory = $true)][string]$Cidr
  )

  $parts = $Cidr.Split('/')
  if ($parts.Count -ne 2) {
    throw "CIDR invalido: $Cidr"
  }

  $prefix = [int]$parts[1]
  if ($prefix -lt 0 -or $prefix -gt 32) {
    throw "Prefixo CIDR invalido em $Cidr"
  }

  $ipNumber = ConvertTo-IPv4Number -IpAddress $IpAddress
  $networkNumber = ConvertTo-IPv4Number -IpAddress $parts[0]
  $mask = [uint32]0
  if ($prefix -gt 0) {
    $mask = [uint32](([uint64]4294967295 -shl (32 - $prefix)) -band [uint64]4294967295)
  }

  return (($ipNumber -band $mask) -eq ($networkNumber -band $mask))
}

function Assert-PrivateIpsInSubnet {
  param([Parameter(Mandatory = $true)][string]$Cidr)

  if ($SkipIpRangeValidation) {
    Write-Host 'Validacao de IPs privados ignorada por parametro -SkipIpRangeValidation.'
    return
  }

  $targets = @(
    [pscustomobject]@{ Name = 'lb'; Ip = $LbPrivateIp },
    [pscustomobject]@{ Name = 'app-1'; Ip = $App1PrivateIp },
    [pscustomobject]@{ Name = 'app-2'; Ip = $App2PrivateIp },
    [pscustomobject]@{ Name = 'db'; Ip = $DbPrivateIp }
  )

  if (-not $SkipBastion) {
    $targets += [pscustomobject]@{ Name = 'bastion'; Ip = $BastionPrivateIp }
  }

  foreach ($target in $targets) {
    if (-not (Test-IPv4InCidr -IpAddress $target.Ip -Cidr $Cidr)) {
      throw "O IP privado $($target.Ip) de $($target.Name) nao pertence a subnet $Subnet ($Cidr). Ajusta -SubnetCidr/-Subnet ou os parametros de IP privado."
    }
  }
}

function New-FirewallRuleSpec {
  param(
    [Parameter(Mandatory = $true)][string]$Name,
    [Parameter(Mandatory = $true)][string]$Direction,
    [Parameter(Mandatory = $true)][string]$Action,
    [Parameter(Mandatory = $true)][string]$Rules,
    [Parameter(Mandatory = $true)][int]$Priority,
    [Parameter(Mandatory = $true)][string[]]$TargetTags,
    [string[]]$SourceRanges = @(),
    [string[]]$SourceTags = @(),
    [string[]]$DestinationRanges = @(),
    [string]$Description = ''
  )

  return [pscustomobject]@{
    Name = $Name
    Direction = $Direction
    Action = $Action
    Rules = $Rules
    Priority = $Priority
    TargetTags = $TargetTags
    SourceRanges = $SourceRanges
    SourceTags = $SourceTags
    DestinationRanges = $DestinationRanges
    Description = $Description
  }
}

function Get-FirewallArgs {
  param(
    [Parameter(Mandatory = $true)][object]$Rule,
    [switch]$Create
  )

  $args = [System.Collections.Generic.List[string]]::new()

  if ($Create) {
    $args.AddRange([string[]]@('compute', 'firewall-rules', 'create', $Rule.Name, "--project=$ProjectId", "--network=$Network"))
  }
  else {
    $args.AddRange([string[]]@('compute', 'firewall-rules', 'update', $Rule.Name, "--project=$ProjectId"))
  }

  if ($Create) {
    $args.Add("--direction=$($Rule.Direction)") | Out-Null
  }
  $args.Add("--priority=$($Rule.Priority)") | Out-Null
  $args.Add("--target-tags=$($Rule.TargetTags -join ',')") | Out-Null

  if (-not [string]::IsNullOrWhiteSpace($Rule.Description)) {
    $args.Add("--description=$($Rule.Description)") | Out-Null
  }

  if ($Rule.Action -eq 'DENY') {
    if ($Create) {
      $args.Add('--action=DENY') | Out-Null
    }
    $args.Add("--rules=$($Rule.Rules)") | Out-Null
  }
  else {
    $args.Add("--allow=$($Rule.Rules)") | Out-Null
  }

  Add-ListArg -Args $args -Name 'source-ranges' -Values $Rule.SourceRanges
  Add-ListArg -Args $args -Name 'source-tags' -Values $Rule.SourceTags
  Add-ListArg -Args $args -Name 'destination-ranges' -Values $Rule.DestinationRanges

  return [string[]]$args
}

function Test-FirewallRuleNetwork {
  param(
    [Parameter(Mandatory = $true)][object]$ExistingRule,
    [Parameter(Mandatory = $true)][string]$ExpectedNetwork
  )

  if (-not ($ExistingRule.PSObject.Properties.Name -contains 'network') -or [string]::IsNullOrWhiteSpace($ExistingRule.network)) {
    return $true
  }

  return ([string]$ExistingRule.network).EndsWith("/$ExpectedNetwork")
}

function Test-FirewallRuleAction {
  param(
    [Parameter(Mandatory = $true)][object]$ExistingRule,
    [Parameter(Mandatory = $true)][string]$ExpectedAction
  )

  $hasAllowed = $ExistingRule.PSObject.Properties.Name -contains 'allowed'
  $hasDenied = $ExistingRule.PSObject.Properties.Name -contains 'denied'

  if ($ExpectedAction -eq 'ALLOW') {
    return $hasAllowed -and -not $hasDenied
  }

  return $hasDenied -and -not $hasAllowed
}

function Ensure-Network {
  $networkInfo = Get-GCloudJsonOrNull -Args @(
    'compute', 'networks', 'describe', $Network,
    "--project=$ProjectId"
  )

  if ($null -ne $networkInfo) {
    Write-Host "Network ja existe: $Network"
    return
  }

  if ($PSCmdlet.ShouldProcess($Network, 'Criar VPC/network')) {
    Invoke-GCloud -Args @(
      'compute', 'networks', 'create', $Network,
      "--project=$ProjectId",
      '--subnet-mode=custom'
    ) | Out-Null
  }
}

function Ensure-Subnet {
  $subnetInfo = Get-GCloudJsonOrNull -Args @(
    'compute', 'networks', 'subnets', 'describe', $Subnet,
    "--project=$ProjectId",
    "--region=$Region"
  )

  if ($null -eq $subnetInfo) {
    Assert-PrivateIpsInSubnet -Cidr $SubnetCidr

    if ($PSCmdlet.ShouldProcess($Subnet, "Criar subnet $SubnetCidr em $Region")) {
      Invoke-GCloud -Args @(
        'compute', 'networks', 'subnets', 'create', $Subnet,
        "--project=$ProjectId",
        "--network=$Network",
        "--region=$Region",
        "--range=$SubnetCidr",
        '--enable-private-ip-google-access'
      ) | Out-Null
    }
    return
  }

  Write-Host "Subnet ja existe: $Subnet ($($subnetInfo.ipCidrRange))"
  if (($subnetInfo.PSObject.Properties.Name -contains 'ipCidrRange') -and $subnetInfo.ipCidrRange -ne $SubnetCidr) {
    Write-Warning "A subnet existente usa $($subnetInfo.ipCidrRange), diferente de -SubnetCidr $SubnetCidr. Confirma que os IPs privados escolhidos pertencem a essa subnet."
  }

  if ($subnetInfo.PSObject.Properties.Name -contains 'ipCidrRange') {
    Assert-PrivateIpsInSubnet -Cidr $subnetInfo.ipCidrRange
  }

  $privateGoogleAccess = $false
  if ($subnetInfo.PSObject.Properties.Name -contains 'privateIpGoogleAccess') {
    $privateGoogleAccess = [bool]$subnetInfo.privateIpGoogleAccess
  }

  if (-not $privateGoogleAccess) {
    if ($PSCmdlet.ShouldProcess($Subnet, 'Ativar Private Google Access')) {
      Invoke-GCloud -Args @(
        'compute', 'networks', 'subnets', 'update', $Subnet,
        "--project=$ProjectId",
        "--region=$Region",
        '--enable-private-ip-google-access'
      ) | Out-Null
    }
  }
}

function Ensure-CloudNat {
  if ($SkipCloudNat) {
    Write-Host 'Cloud NAT ignorado por parametro -SkipCloudNat.'
    return
  }

  $routerInfo = Get-GCloudJsonOrNull -Args @(
    'compute', 'routers', 'describe', $CloudRouterName,
    "--project=$ProjectId",
    "--region=$Region"
  )

  if ($null -eq $routerInfo) {
    if ($PSCmdlet.ShouldProcess($CloudRouterName, 'Criar Cloud Router para NAT')) {
      Invoke-GCloud -Args @(
        'compute', 'routers', 'create', $CloudRouterName,
        "--project=$ProjectId",
        "--region=$Region",
        "--network=$Network"
      ) | Out-Null
    }
  }
  else {
    Write-Host "Cloud Router ja existe: $CloudRouterName"
  }

  $natInfo = Get-GCloudJsonOrNull -Args @(
    'compute', 'routers', 'nats', 'describe', $CloudNatName,
    "--project=$ProjectId",
    "--region=$Region",
    "--router=$CloudRouterName"
  )

  $natArgs = @(
    "--project=$ProjectId",
    "--region=$Region",
    "--router=$CloudRouterName",
    '--nat-all-subnet-ip-ranges',
    '--auto-allocate-nat-external-ips'
  )

  if ($null -eq $natInfo) {
    if ($PSCmdlet.ShouldProcess($CloudNatName, 'Criar Cloud NAT para bootstrap das VMs privadas')) {
      Invoke-GCloud -Args (@('compute', 'routers', 'nats', 'create', $CloudNatName) + $natArgs) | Out-Null
    }
    return
  }

  Write-Host "Cloud NAT ja existe: $CloudNatName"
  if ($PSCmdlet.ShouldProcess($CloudNatName, 'Atualizar Cloud NAT para todas as subnets')) {
    Invoke-GCloud -Args (@('compute', 'routers', 'nats', 'update', $CloudNatName) + $natArgs) | Out-Null
  }
}

function Ensure-FirewallRule {
  param([Parameter(Mandatory = $true)][object]$Rule)

  $existingRule = Get-GCloudJsonOrNull -Args @(
    'compute', 'firewall-rules', 'describe', $Rule.Name,
    "--project=$ProjectId"
  )

  if ($null -eq $existingRule) {
    if ($PSCmdlet.ShouldProcess($Rule.Name, 'Criar regra de firewall')) {
      Invoke-GCloud -Args (Get-FirewallArgs -Rule $Rule -Create) | Out-Null
    }
    return
  }

  if (-not (Test-FirewallRuleNetwork -ExistingRule $existingRule -ExpectedNetwork $Network)) {
    throw "A regra '$($Rule.Name)' ja existe noutra network: $($existingRule.network). Apaga-a manualmente ou usa outro nome/network."
  }

  if (($existingRule.PSObject.Properties.Name -contains 'direction') -and $existingRule.direction -ne $Rule.Direction) {
    throw "A regra '$($Rule.Name)' ja existe com direction=$($existingRule.direction), mas era esperado $($Rule.Direction). Recria a regra manualmente para alterar direction."
  }

  if (-not (Test-FirewallRuleAction -ExistingRule $existingRule -ExpectedAction $Rule.Action)) {
    throw "A regra '$($Rule.Name)' ja existe com action diferente de $($Rule.Action). Recria a regra manualmente para alterar allow/deny."
  }

  if ($NoUpdateExisting) {
    Write-Host "Firewall rule ja existe, sem atualizar: $($Rule.Name)"
    return
  }

  if ($PSCmdlet.ShouldProcess($Rule.Name, 'Atualizar regra de firewall')) {
    Invoke-GCloud -Args (Get-FirewallArgs -Rule $Rule) | Out-Null
  }
}

function Get-FirewallRules {
  $rules = @(
    New-FirewallRuleSpec -Name 'ptir-allow-lb-public' -Direction 'INGRESS' -Action 'ALLOW' -Rules 'tcp:80,tcp:443' -Priority 1000 -SourceRanges @('0.0.0.0/0') -TargetTags @('ptir-lb') -Description 'NET.10 - entrada publica HTTP/HTTPS apenas no load balancer'
    New-FirewallRuleSpec -Name 'ptir-allow-lb-to-app' -Direction 'INGRESS' -Action 'ALLOW' -Rules 'tcp:5001-5002' -Priority 1000 -SourceTags @('ptir-lb') -TargetTags @('ptir-app') -Description 'NET.06 - LB comunica com backends'
    New-FirewallRuleSpec -Name 'ptir-allow-app-to-db' -Direction 'INGRESS' -Action 'ALLOW' -Rules 'tcp:27017-27019' -Priority 1000 -SourceTags @('ptir-app') -TargetTags @('ptir-db') -Description 'NET.07 - app comunica com MongoDB'
    New-FirewallRuleSpec -Name 'ptir-deny-lb-to-db' -Direction 'INGRESS' -Action 'DENY' -Rules 'all' -Priority 900 -SourceTags @('ptir-lb') -TargetTags @('ptir-db') -Description 'NET.06 - bloqueia acesso direto do LB a DB'
    New-FirewallRuleSpec -Name 'ptir-deny-app-to-lb' -Direction 'INGRESS' -Action 'DENY' -Rules 'all' -Priority 900 -SourceTags @('ptir-app') -TargetTags @('ptir-lb') -Description 'NET.07 - bloqueia app para LB'
    New-FirewallRuleSpec -Name 'ptir-allow-app-egress-to-db' -Direction 'EGRESS' -Action 'ALLOW' -Rules 'tcp:27017-27019' -Priority 1000 -DestinationRanges @("$DbPrivateIp/32") -TargetTags @('ptir-app') -Description 'NET.08 - app egress apenas para MongoDB'
    New-FirewallRuleSpec -Name 'ptir-allow-app-egress-bootstrap' -Direction 'EGRESS' -Action 'ALLOW' -Rules 'tcp:80,tcp:443,udp:53,tcp:53' -Priority 1000 -DestinationRanges @('0.0.0.0/0') -TargetTags @('ptir-app') -Description 'BOOT - app pode descarregar dependencias e artefactos'
    New-FirewallRuleSpec -Name 'ptir-allow-app-egress-https' -Direction 'EGRESS' -Action 'ALLOW' -Rules 'tcp:443' -Priority 1000 -DestinationRanges @('0.0.0.0/0') -TargetTags @('ptir-app') -Description 'NET.08 - app pode usar HTTPS externo'
    New-FirewallRuleSpec -Name 'ptir-allow-app-egress-smtp' -Direction 'EGRESS' -Action 'ALLOW' -Rules 'tcp:587' -Priority 1000 -DestinationRanges @('0.0.0.0/0') -TargetTags @('ptir-app') -Description 'NET.08 - app pode usar SMTP submission'
    New-FirewallRuleSpec -Name 'ptir-deny-app-egress-all' -Direction 'EGRESS' -Action 'DENY' -Rules 'all' -Priority 65534 -TargetTags @('ptir-app') -Description 'NET.08 - deny egress app por defeito'
    New-FirewallRuleSpec -Name 'ptir-allow-lb-egress-to-app' -Direction 'EGRESS' -Action 'ALLOW' -Rules 'tcp:5001-5002' -Priority 1000 -DestinationRanges @("$App1PrivateIp/32", "$App2PrivateIp/32") -TargetTags @('ptir-lb') -Description 'NET.08 - LB faz proxy apenas para backends'
    New-FirewallRuleSpec -Name 'ptir-allow-lb-egress-bootstrap' -Direction 'EGRESS' -Action 'ALLOW' -Rules 'tcp:80,tcp:443,udp:53,tcp:53' -Priority 1000 -DestinationRanges @('0.0.0.0/0') -TargetTags @('ptir-lb') -Description 'BOOT - LB pode descarregar dependencias e artefactos'
    New-FirewallRuleSpec -Name 'ptir-deny-lb-egress-all' -Direction 'EGRESS' -Action 'DENY' -Rules 'all' -Priority 65534 -TargetTags @('ptir-lb') -Description 'NET.08 - deny egress LB por defeito'
    New-FirewallRuleSpec -Name 'ptir-allow-db-egress-bootstrap' -Direction 'EGRESS' -Action 'ALLOW' -Rules 'tcp:80,tcp:443,udp:53,tcp:53' -Priority 1000 -DestinationRanges @('0.0.0.0/0') -TargetTags @('ptir-db') -Description 'BOOT - DB pode descarregar dependencias e artefactos'
    New-FirewallRuleSpec -Name 'ptir-deny-db-egress-all' -Direction 'EGRESS' -Action 'DENY' -Rules 'all' -Priority 65534 -TargetTags @('ptir-db') -Description 'NET.08 - DB nao inicia ligacoes'
    New-FirewallRuleSpec -Name 'ptir-allow-iap-ssh-to-vms' -Direction 'INGRESS' -Action 'ALLOW' -Rules 'tcp:22' -Priority 850 -SourceRanges @('35.235.240.0/20') -TargetTags @('ptir-lb', 'ptir-app', 'ptir-db') -Description 'SEC.07 - SSH via IAP para VMs geridas'
    New-FirewallRuleSpec -Name 'ptir-deny-direct-ssh-to-vms' -Direction 'INGRESS' -Action 'DENY' -Rules 'tcp:22' -Priority 950 -SourceRanges @('0.0.0.0/0') -TargetTags @('ptir-lb', 'ptir-app', 'ptir-db') -Description 'SEC.07 - bloqueia SSH direto para VMs geridas'
  )

  if (-not $SkipBastion) {
    $rules += @(
      New-FirewallRuleSpec -Name 'ptir-allow-iap-ssh-to-bastion' -Direction 'INGRESS' -Action 'ALLOW' -Rules 'tcp:22' -Priority 850 -SourceRanges @('35.235.240.0/20') -TargetTags @('ptir-bastion') -Description 'SEC.07 - SSH via IAP para bastion'
      New-FirewallRuleSpec -Name 'ptir-allow-ssh-admin-to-bastion' -Direction 'INGRESS' -Action 'ALLOW' -Rules 'tcp:22' -Priority 900 -SourceRanges $BastionAdminSourceRanges -TargetTags @('ptir-bastion') -Description 'SEC.07 - SSH administrativo para bastion'
      New-FirewallRuleSpec -Name 'ptir-deny-ssh-to-bastion' -Direction 'INGRESS' -Action 'DENY' -Rules 'tcp:22' -Priority 950 -SourceRanges @('0.0.0.0/0') -TargetTags @('ptir-bastion') -Description 'SEC.07 - bloqueia SSH nao autorizado para bastion'
      New-FirewallRuleSpec -Name 'ptir-allow-ssh-bastion-to-vms' -Direction 'INGRESS' -Action 'ALLOW' -Rules 'tcp:22' -Priority 900 -SourceTags @('ptir-bastion') -TargetTags @('ptir-lb', 'ptir-app', 'ptir-db') -Description 'SEC.07 - bastion administra VMs geridas'
    )
  }

  return $rules
}

Require-GCloud

if ([string]::IsNullOrWhiteSpace($Region)) {
  if ([string]::IsNullOrWhiteSpace($Zone)) {
    throw 'Define -Region ou -Zone para configurar a subnet regional.'
  }

  $Region = Resolve-RegionFromZone -Value $Zone
}

if (-not $BastionAdminSourceRanges -or $BastionAdminSourceRanges.Count -eq 0) {
  throw 'Define pelo menos uma origem em -BastionAdminSourceRanges para SSH administrativo no bastion.'
}

Write-Host '[US-00 AUTO.03] A configurar networking e firewall no Google Cloud...'
Write-Host "Projeto : $ProjectId"
Write-Host "Regiao  : $Region"
Write-Host "Network : $Network"
Write-Host "Subnet  : $Subnet"

if ($SkipNetworkSetup) {
  Write-Host 'Setup de network/subnet ignorado por parametro -SkipNetworkSetup.'
}
else {
  Ensure-Network
  Ensure-Subnet
  Ensure-CloudNat
}

foreach ($rule in Get-FirewallRules) {
  Ensure-FirewallRule -Rule $rule
}

Write-Host ''
Write-Host 'AUTO.03 validado: networking e firewall configurados de forma declarativa.'
