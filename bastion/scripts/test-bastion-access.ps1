[CmdletBinding()]
param(
  [Parameter(Mandatory = $true)]
  [string]$ProjectId,

  [Parameter(Mandatory = $true)]
  [string]$Zone,

  [string]$BastionName = 'ptir-bastion',
  [string[]]$PrivateInstanceNames = @('ptir-app-1', 'ptir-app-2', 'ptir-db-1'),
  [string[]]$SshTargetInstanceNames = @('ptir-lb-1', 'ptir-app-1', 'ptir-app-2', 'ptir-db-1'),
  [string]$SshUser = '',
  [string]$KeyName = 'ptir_bastion_vm_key',
  [switch]$SkipSshProbe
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

function Get-Instance {
  param([Parameter(Mandatory = $true)][string]$Name)

  $json = Invoke-GCloud -Args @(
    'compute', 'instances', 'describe', $Name,
    "--project=$ProjectId",
    "--zone=$Zone",
    '--format=json'
  )

  return (($json | Out-String) | ConvertFrom-Json)
}

function Get-FirewallRule {
  param([Parameter(Mandatory = $true)][string]$Name)

  $json = Invoke-GCloud -Args @(
    'compute', 'firewall-rules', 'describe', $Name,
    "--project=$ProjectId",
    '--format=json'
  )

  return (($json | Out-String) | ConvertFrom-Json)
}

function Assert-Condition {
  param(
    [Parameter(Mandatory = $true)][bool]$Condition,
    [Parameter(Mandatory = $true)][string]$Message
  )

  if (-not $Condition) {
    throw $Message
  }
}

function Assert-ContainsAll {
  param(
    [Parameter(Mandatory = $true)][object[]]$Actual,
    [Parameter(Mandatory = $true)][string[]]$Expected,
    [Parameter(Mandatory = $true)][string]$Label
  )

  foreach ($item in $Expected) {
    if ($Actual -notcontains $item) {
      throw "$Label nao contem '$item'."
    }
  }
}

function Test-Tcp22Allowed {
  param([Parameter(Mandatory = $true)][object]$Rule)

  foreach ($allowed in @($Rule.allowed)) {
    if ($allowed.IPProtocol -ne 'tcp') {
      continue
    }

    if (-not $allowed.ports -or @($allowed.ports) -contains '22') {
      return $true
    }
  }

  return $false
}

function Test-Tcp22Denied {
  param([Parameter(Mandatory = $true)][object]$Rule)

  foreach ($denied in @($Rule.denied)) {
    if ($denied.IPProtocol -ne 'tcp') {
      continue
    }

    if (-not $denied.ports -or @($denied.ports) -contains '22') {
      return $true
    }
  }

  return $false
}

function Test-HasExternalIp {
  param([Parameter(Mandatory = $true)][object]$Instance)

  foreach ($networkInterface in @($Instance.networkInterfaces)) {
    if (-not ($networkInterface.PSObject.Properties.Name -contains 'accessConfigs')) {
      continue
    }

    foreach ($accessConfig in @($networkInterface.accessConfigs)) {
      if (-not [string]::IsNullOrWhiteSpace($accessConfig.natIP)) {
        return $true
      }
    }
  }

  return $false
}

function Get-InternalIp {
  param([Parameter(Mandatory = $true)][object]$Instance)

  $networkInterface = @($Instance.networkInterfaces | Select-Object -First 1)
  if (-not $networkInterface -or [string]::IsNullOrWhiteSpace($networkInterface.networkIP)) {
    throw "A instancia '$($Instance.name)' nao tem IP privado na interface principal."
  }

  return [string]$networkInterface.networkIP
}

function Test-SshThroughBastion {
  param(
    [Parameter(Mandatory = $true)][string]$TargetName,
    [Parameter(Mandatory = $true)][string]$TargetInternalIp
  )

  $remoteCommand = "ssh -i ~/.ssh/$KeyName -o BatchMode=yes -o IdentitiesOnly=yes -o ConnectTimeout=8 -o StrictHostKeyChecking=accept-new ${SshUser}@${TargetInternalIp} 'hostname'"

  Invoke-GCloud -Args @(
    'compute', 'ssh', "${SshUser}@${BastionName}",
    "--project=$ProjectId",
    "--zone=$Zone",
    "--command=$remoteCommand"
  ) | Out-Null

  Write-Host "  OK: $BastionName -> $TargetName ($TargetInternalIp)"
}

Require-Command gcloud

Write-Host '[US-00 TST.17] A validar bastion e acesso administrativo...'

$bastion = Get-Instance -Name $BastionName
Assert-ContainsAll -Actual @($bastion.tags.items) -Expected @('ptir-bastion') -Label "Tags de $BastionName"
Write-Host "Bastion encontrado: $BastionName ($(Get-InternalIp -Instance $bastion))"

foreach ($privateName in $PrivateInstanceNames) {
  $privateInstance = Get-Instance -Name $privateName
  Assert-Condition -Condition (-not (Test-HasExternalIp -Instance $privateInstance)) -Message "$privateName tem EXTERNAL_IP; acesso direto nao esta restringido."
  Write-Host "  OK: $privateName sem EXTERNAL_IP"
}

$adminToBastionRule = Get-FirewallRule -Name 'ptir-allow-ssh-admin-to-bastion'
Assert-Condition -Condition ($adminToBastionRule.direction -eq 'INGRESS') -Message 'ptir-allow-ssh-admin-to-bastion nao e INGRESS.'
Assert-Condition -Condition (Test-Tcp22Allowed -Rule $adminToBastionRule) -Message 'ptir-allow-ssh-admin-to-bastion nao permite tcp/22.'
Assert-ContainsAll -Actual @($adminToBastionRule.targetTags) -Expected @('ptir-bastion') -Label 'targetTags de ptir-allow-ssh-admin-to-bastion'
Write-Host '  OK: firewall permite SSH administrativo apenas para o bastion'

$denyBastionRule = Get-FirewallRule -Name 'ptir-deny-ssh-to-bastion'
Assert-Condition -Condition ($denyBastionRule.direction -eq 'INGRESS') -Message 'ptir-deny-ssh-to-bastion nao e INGRESS.'
Assert-Condition -Condition (Test-Tcp22Denied -Rule $denyBastionRule) -Message 'ptir-deny-ssh-to-bastion nao bloqueia tcp/22.'
Assert-ContainsAll -Actual @($denyBastionRule.sourceRanges) -Expected @('0.0.0.0/0') -Label 'sourceRanges de ptir-deny-ssh-to-bastion'
Assert-ContainsAll -Actual @($denyBastionRule.targetTags) -Expected @('ptir-bastion') -Label 'targetTags de ptir-deny-ssh-to-bastion'
Assert-Condition -Condition ([int]$adminToBastionRule.priority -lt [int]$denyBastionRule.priority) -Message 'A regra allow admin -> bastion deve ter prioridade numerica menor que a regra deny do bastion.'
Write-Host '  OK: SSH para bastion fica restrito as origens administrativas permitidas'

$bastionToVmsRule = Get-FirewallRule -Name 'ptir-allow-ssh-bastion-to-vms'
Assert-Condition -Condition ($bastionToVmsRule.direction -eq 'INGRESS') -Message 'ptir-allow-ssh-bastion-to-vms nao e INGRESS.'
Assert-Condition -Condition (Test-Tcp22Allowed -Rule $bastionToVmsRule) -Message 'ptir-allow-ssh-bastion-to-vms nao permite tcp/22.'
Assert-ContainsAll -Actual @($bastionToVmsRule.sourceTags) -Expected @('ptir-bastion') -Label 'sourceTags de ptir-allow-ssh-bastion-to-vms'
Assert-ContainsAll -Actual @($bastionToVmsRule.targetTags) -Expected @('ptir-lb', 'ptir-app', 'ptir-db') -Label 'targetTags de ptir-allow-ssh-bastion-to-vms'
Write-Host '  OK: firewall permite SSH do bastion para as VMs geridas'

$denyRule = Get-FirewallRule -Name 'ptir-deny-direct-ssh-to-vms'
Assert-Condition -Condition ($denyRule.direction -eq 'INGRESS') -Message 'ptir-deny-direct-ssh-to-vms nao e INGRESS.'
Assert-Condition -Condition (Test-Tcp22Denied -Rule $denyRule) -Message 'ptir-deny-direct-ssh-to-vms nao bloqueia tcp/22.'
Assert-ContainsAll -Actual @($denyRule.sourceRanges) -Expected @('0.0.0.0/0') -Label 'sourceRanges de ptir-deny-direct-ssh-to-vms'
Assert-ContainsAll -Actual @($denyRule.targetTags) -Expected @('ptir-lb', 'ptir-app', 'ptir-db') -Label 'targetTags de ptir-deny-direct-ssh-to-vms'
Assert-Condition -Condition ([int]$bastionToVmsRule.priority -lt [int]$denyRule.priority) -Message 'A regra allow do bastion deve ter prioridade numerica menor que a regra deny.'
Write-Host '  OK: SSH direto para VMs geridas fica bloqueado'

if ($SkipSshProbe) {
  Write-Host 'Probe SSH runtime ignorado por parametro -SkipSshProbe.'
}
else {
  if ([string]::IsNullOrWhiteSpace($SshUser)) {
    throw 'Define -SshUser para executar o probe SSH bastion -> VM, ou usa -SkipSshProbe para validar apenas configuracao.'
  }

  Write-Host 'A testar SSH real atraves do bastion...'
  foreach ($targetName in $SshTargetInstanceNames) {
    $targetInstance = Get-Instance -Name $targetName
    Test-SshThroughBastion -TargetName $targetName -TargetInternalIp (Get-InternalIp -Instance $targetInstance)
  }
}

Write-Host ''
Write-Host 'TST.17 validado: acesso administrativo exclusivo via bastion.'
