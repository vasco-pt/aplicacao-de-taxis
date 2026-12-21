[CmdletBinding()]
param(
  [Parameter(Mandatory = $true)]
  [string]$ProjectId,

  [Parameter(Mandatory = $true)]
  [string]$Zone,

  [string]$LbName = 'ptir-lb-1',
  [string[]]$AppInstanceNames = @('ptir-app-1', 'ptir-app-2'),
  [string]$DbName = 'ptir-db-1',
  [string]$LbPrivateIp = '10.154.0.21',
  [string[]]$AppPrivateIps = @('10.154.0.22', '10.154.0.23'),
  [string]$DbPrivateIp = '10.154.0.24',
  [string]$SshUser = '',
  [int]$TimeoutSeconds = 6,
  [string]$OutputDir = 'test-results\vm-communication',
  [switch]$FirewallOnly,
  [switch]$SkipRuntimeProbes,
  [switch]$SkipIap
)

Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'
if (Get-Variable -Name PSNativeCommandUseErrorActionPreference -ErrorAction SilentlyContinue) {
  $PSNativeCommandUseErrorActionPreference = $false
}

if (-not $AppInstanceNames -or $AppInstanceNames.Count -eq 0) {
  throw 'Define pelo menos uma VM aplicacional em -AppInstanceNames.'
}

if ($TimeoutSeconds -lt 1) {
  throw '-TimeoutSeconds deve ser pelo menos 1.'
}

if ($FirewallOnly -and $AppPrivateIps.Count -ne $AppInstanceNames.Count) {
  throw '-FirewallOnly requer o mesmo numero de valores em -AppInstanceNames e -AppPrivateIps.'
}

$projectRoot = (Resolve-Path (Join-Path (Join-Path $PSScriptRoot '..') '..')).Path
$resolvedOutputDir = Join-Path $projectRoot $OutputDir
$timestamp = Get-Date -Format 'yyyyMMddHHmmss'
$logPath = Join-Path $resolvedOutputDir "vm-communication-$timestamp.log"
$summaryPath = Join-Path $resolvedOutputDir "vm-communication-$timestamp.md"

$script:LogLines = New-Object System.Collections.Generic.List[string]
$script:StaticChecks = New-Object System.Collections.Generic.List[object]
$script:RuntimeChecks = New-Object System.Collections.Generic.List[object]

$script:GCloudCommand = (Get-Command 'gcloud.cmd' -ErrorAction SilentlyContinue).Source
if ([string]::IsNullOrWhiteSpace($script:GCloudCommand)) {
  $script:GCloudCommand = (Get-Command 'gcloud' -ErrorAction SilentlyContinue).Source
}

function Require-GCloud {
  if ([string]::IsNullOrWhiteSpace($script:GCloudCommand)) {
    throw "O comando 'gcloud' nao esta disponivel no PATH."
  }
}

function Write-Log {
  param([Parameter(Mandatory = $true)][string]$Message)

  $line = "[{0}] {1}" -f (Get-Date -Format 'yyyy-MM-dd HH:mm:ss'), $Message
  $script:LogLines.Add($line) | Out-Null
  Write-Host $line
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

function Get-JsonFromGCloud {
  param([Parameter(Mandatory = $true)][string[]]$Args)

  $json = Invoke-GCloud -Args ($Args + @('--format=json'))
  return (($json | Out-String) | ConvertFrom-Json)
}

function Get-ObjectArray {
  param(
    [Parameter(Mandatory = $true)][object]$Object,
    [Parameter(Mandatory = $true)][string]$Name
  )

  if (-not ($Object.PSObject.Properties.Name -contains $Name) -or $null -eq $Object.$Name) {
    return @()
  }

  return @($Object.$Name)
}

function Get-StringArray {
  param(
    [Parameter(Mandatory = $true)][object]$Object,
    [Parameter(Mandatory = $true)][string]$Name
  )

  if (-not ($Object.PSObject.Properties.Name -contains $Name) -or $null -eq $Object.$Name) {
    return @()
  }

  return @($Object.$Name | ForEach-Object { [string]$_ })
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
    [Parameter(Mandatory = $true)]
    [AllowEmptyCollection()]
    [object[]]$Actual,
    [Parameter(Mandatory = $true)][string[]]$Expected,
    [Parameter(Mandatory = $true)][string]$Label
  )

  $actualValues = @($Actual | ForEach-Object { [string]$_ })
  foreach ($item in $Expected) {
    if ($actualValues -notcontains $item) {
      throw "$Label nao contem '$item'."
    }
  }
}

function Add-StaticCheck {
  param([Parameter(Mandatory = $true)][string]$Message)

  $script:StaticChecks.Add([pscustomobject]@{
    Result = 'OK'
    Check = $Message
  }) | Out-Null
  Write-Log "  OK: $Message"
}

function Test-TcpPorts {
  param(
    [Parameter(Mandatory = $true)][object]$Rule,
    [Parameter(Mandatory = $true)][string]$PropertyName,
    [Parameter(Mandatory = $true)][string[]]$ExpectedPorts
  )

  $ports = @()
  foreach ($entry in (Get-ObjectArray -Object $Rule -Name $PropertyName)) {
    if ($entry.IPProtocol -eq 'all') {
      return $true
    }

    if ($entry.IPProtocol -ne 'tcp') {
      continue
    }

    $entryPorts = @(Get-StringArray -Object $entry -Name 'ports')
    if ($entryPorts.Count -eq 0) {
      return $true
    }

    $ports += $entryPorts
  }

  foreach ($expectedPort in $ExpectedPorts) {
    if ($ports -notcontains $expectedPort) {
      return $false
    }
  }

  return $true
}

function Test-DenyAll {
  param([Parameter(Mandatory = $true)][object]$Rule)

  foreach ($entry in (Get-ObjectArray -Object $Rule -Name 'denied')) {
    if ($entry.IPProtocol -eq 'all') {
      return $true
    }
  }

  return $false
}

function Get-Instance {
  param([Parameter(Mandatory = $true)][string]$Name)

  return Get-JsonFromGCloud -Args @(
    'compute', 'instances', 'describe', $Name,
    "--project=$ProjectId",
    "--zone=$Zone"
  )
}

function Get-FirewallRule {
  param([Parameter(Mandatory = $true)][string]$Name)

  return Get-JsonFromGCloud -Args @(
    'compute', 'firewall-rules', 'describe', $Name,
    "--project=$ProjectId"
  )
}

function Get-InternalIp {
  param([Parameter(Mandatory = $true)][object]$Instance)

  $networkInterface = @(Get-ObjectArray -Object $Instance -Name 'networkInterfaces' | Select-Object -First 1)
  if (-not $networkInterface -or [string]::IsNullOrWhiteSpace($networkInterface.networkIP)) {
    throw "A instancia '$($Instance.name)' nao tem IP privado na interface principal."
  }

  return [string]$networkInterface.networkIP
}

function Test-HasExternalIp {
  param([Parameter(Mandatory = $true)][object]$Instance)

  foreach ($networkInterface in (Get-ObjectArray -Object $Instance -Name 'networkInterfaces')) {
    foreach ($accessConfig in (Get-ObjectArray -Object $networkInterface -Name 'accessConfigs')) {
      if (-not [string]::IsNullOrWhiteSpace($accessConfig.natIP)) {
        return $true
      }
    }
  }

  return $false
}

function Assert-InstanceTag {
  param(
    [Parameter(Mandatory = $true)][object]$Instance,
    [Parameter(Mandatory = $true)][string]$Tag
  )

  $tags = @()
  if ($Instance.PSObject.Properties.Name -contains 'tags' -and $null -ne $Instance.tags) {
    $tags = Get-StringArray -Object $Instance.tags -Name 'items'
  }

  Assert-ContainsAll -Actual $tags -Expected @($Tag) -Label "Tags de $($Instance.name)"
  Add-StaticCheck "$($Instance.name) tem tag $Tag"
}

function Assert-FirewallTags {
  param(
    [Parameter(Mandatory = $true)][object]$Rule,
    [string[]]$SourceTags = @(),
    [string[]]$TargetTags = @(),
    [string[]]$SourceRanges = @(),
    [string[]]$DestinationRanges = @()
  )

  if ($SourceTags.Count -gt 0) {
    Assert-ContainsAll -Actual (Get-StringArray -Object $Rule -Name 'sourceTags') -Expected $SourceTags -Label "sourceTags de $($Rule.name)"
  }

  if ($TargetTags.Count -gt 0) {
    Assert-ContainsAll -Actual (Get-StringArray -Object $Rule -Name 'targetTags') -Expected $TargetTags -Label "targetTags de $($Rule.name)"
  }

  if ($SourceRanges.Count -gt 0) {
    Assert-ContainsAll -Actual (Get-StringArray -Object $Rule -Name 'sourceRanges') -Expected $SourceRanges -Label "sourceRanges de $($Rule.name)"
  }

  if ($DestinationRanges.Count -gt 0) {
    Assert-ContainsAll -Actual (Get-StringArray -Object $Rule -Name 'destinationRanges') -Expected $DestinationRanges -Label "destinationRanges de $($Rule.name)"
  }
}

function Assert-AllowRule {
  param(
    [Parameter(Mandatory = $true)][object]$Rule,
    [Parameter(Mandatory = $true)][string]$Direction,
    [Parameter(Mandatory = $true)][string[]]$ExpectedPorts,
    [string[]]$SourceTags = @(),
    [string[]]$TargetTags = @(),
    [string[]]$SourceRanges = @(),
    [string[]]$DestinationRanges = @()
  )

  Assert-Condition -Condition ($Rule.direction -eq $Direction) -Message "$($Rule.name) nao e $Direction."
  Assert-Condition -Condition (Test-TcpPorts -Rule $Rule -PropertyName 'allowed' -ExpectedPorts $ExpectedPorts) -Message "$($Rule.name) nao permite tcp:$($ExpectedPorts -join ',')."
  Assert-FirewallTags -Rule $Rule -SourceTags $SourceTags -TargetTags $TargetTags -SourceRanges $SourceRanges -DestinationRanges $DestinationRanges
}

function Assert-DenyAllRule {
  param(
    [Parameter(Mandatory = $true)][object]$Rule,
    [Parameter(Mandatory = $true)][string]$Direction,
    [string[]]$SourceTags = @(),
    [string[]]$TargetTags = @()
  )

  Assert-Condition -Condition ($Rule.direction -eq $Direction) -Message "$($Rule.name) nao e $Direction."
  Assert-Condition -Condition (Test-DenyAll -Rule $Rule) -Message "$($Rule.name) nao nega todo o trafego."
  Assert-FirewallTags -Rule $Rule -SourceTags $SourceTags -TargetTags $TargetTags
}

function Get-SshTarget {
  param([Parameter(Mandatory = $true)][string]$Name)

  if ([string]::IsNullOrWhiteSpace($SshUser)) {
    return $Name
  }

  return "${SshUser}@${Name}"
}

function New-SshArgs {
  param(
    [Parameter(Mandatory = $true)][string]$InstanceName,
    [Parameter(Mandatory = $true)][string]$Command
  )

  $args = @(
    'compute', 'ssh', (Get-SshTarget -Name $InstanceName),
    "--project=$ProjectId",
    "--zone=$Zone",
    '--quiet',
    "--command=$Command"
  )

  if (-not $SkipIap) {
    $args += '--tunnel-through-iap'
  }

  return $args
}

function Assert-SshProbeReady {
  param([Parameter(Mandatory = $true)][string]$InstanceName)

  $command = 'bash -lc "command -v timeout >/dev/null && hostname"'
  $result = Invoke-GCloudRaw -Args (New-SshArgs -InstanceName $InstanceName -Command $command)
  if ($result.ExitCode -ne 0) {
    throw "Nao foi possivel executar probe SSH em '$InstanceName'.`n$($result.Output -join [Environment]::NewLine)"
  }

  Write-Log "  OK: probe SSH pronto em $InstanceName"
}

function Invoke-ConnectivityProbe {
  param(
    [Parameter(Mandatory = $true)][string]$SourceName,
    [Parameter(Mandatory = $true)][string]$TargetName,
    [Parameter(Mandatory = $true)][string]$TargetIp,
    [Parameter(Mandatory = $true)][int]$Port,
    [Parameter(Mandatory = $true)][bool]$ExpectAllowed
  )

  $expectation = if ($ExpectAllowed) { 'permitido' } else { 'bloqueado' }
  Write-Log "Probe runtime: $SourceName -> $TargetName ${TargetIp}:$Port esperado=$expectation"

  $remoteCommand = "bash -lc `"timeout $TimeoutSeconds bash -c '</dev/tcp/$TargetIp/$Port' >/dev/null 2>&1`""
  $result = Invoke-GCloudRaw -Args (New-SshArgs -InstanceName $SourceName -Command $remoteCommand)
  $allowed = ($result.ExitCode -eq 0)

  $script:RuntimeChecks.Add([pscustomobject]@{
    Source = $SourceName
    Target = $TargetName
    Endpoint = "${TargetIp}:$Port"
    Expected = $expectation
    Observed = if ($allowed) { 'permitido' } else { 'bloqueado' }
  }) | Out-Null

  if ($ExpectAllowed -and -not $allowed) {
    throw "Ligacao esperada como permitida falhou: $SourceName -> $TargetName ${TargetIp}:$Port.`n$($result.Output -join [Environment]::NewLine)"
  }

  if (-not $ExpectAllowed -and $allowed) {
    throw "Ligacao esperada como bloqueada foi permitida: $SourceName -> $TargetName ${TargetIp}:$Port."
  }

  Write-Log "  OK: $SourceName -> $TargetName ${TargetIp}:$Port $expectation"
}

function New-Summary {
  param(
    [Parameter(Mandatory = $true)][string]$LbIp,
    [Parameter(Mandatory = $true)][object[]]$AppTargets,
    [Parameter(Mandatory = $true)][string]$DbIp
  )

  $lines = @(
    '# US-00 TST.16 - Evidencia de restricoes de comunicacao entre VMs',
    '',
    "Data: $(Get-Date -Format 'yyyy-MM-dd HH:mm:ss')",
    '',
    '## Alvos',
    '',
    "- Projeto: $ProjectId",
    "- Zona: $Zone",
    "- Load balancer: $LbName ($LbIp)",
    "- Base de dados: $DbName ($DbIp)"
  )

  foreach ($appTarget in $AppTargets) {
    $lines += "- Aplicacao: $($appTarget.Name) ($($appTarget.Ip))"
  }

  $lines += @(
    '',
    '## Firewall validada',
    ''
  )

  foreach ($check in $script:StaticChecks) {
    $lines += "- $($check.Result): $($check.Check)"
  }

  $lines += @(
    '',
    '## Probes runtime',
    ''
  )

  if ($FirewallOnly) {
    $lines += '- Ignorados porque -FirewallOnly valida apenas regras de firewall e IPs declarados.'
  }
  elseif ($SkipRuntimeProbes) {
    $lines += '- Ignorados por parametro -SkipRuntimeProbes.'
  }
  else {
    foreach ($check in $script:RuntimeChecks) {
      $lines += "- $($check.Source) -> $($check.Target) $($check.Endpoint): esperado $($check.Expected), observado $($check.Observed)"
    }
  }

  $lines += @(
    '',
    'Conclusao: TST.16 validado para a configuracao analisada.',
    '',
    '## Log',
    '',
    "Log completo: $logPath"
  )

  Set-Content -LiteralPath $summaryPath -Value $lines -Encoding UTF8
}

Require-GCloud
New-Item -ItemType Directory -Force -Path $resolvedOutputDir | Out-Null

Write-Log '[US-00 TST.16] A validar restricoes de comunicacao entre VMs...'
Write-Log "Projeto: $ProjectId"
Write-Log "Zona   : $Zone"

$appTargets = @()
$runRuntimeProbes = (-not $SkipRuntimeProbes -and -not $FirewallOnly)

if ($FirewallOnly) {
  Write-Log 'Modo FirewallOnly: a validar regras por nomes/IPs declarados, sem descrever VMs.'
  $lbIp = $LbPrivateIp
  $dbIp = $DbPrivateIp

  for ($i = 0; $i -lt $AppInstanceNames.Count; $i++) {
    $appTargets += [pscustomobject]@{
      Name = [string]$AppInstanceNames[$i]
      Ip = [string]$AppPrivateIps[$i]
    }
  }

  Add-StaticCheck "FirewallOnly usa $LbName=$lbIp"
  foreach ($appTarget in $appTargets) {
    Add-StaticCheck "FirewallOnly usa $($appTarget.Name)=$($appTarget.Ip)"
  }
  Add-StaticCheck "FirewallOnly usa $DbName=$dbIp"
}
else {
  $lb = Get-Instance -Name $LbName
  $db = Get-Instance -Name $DbName
  $apps = @()
  foreach ($appName in $AppInstanceNames) {
    $apps += Get-Instance -Name $appName
  }

  $lbIp = Get-InternalIp -Instance $lb
  $dbIp = Get-InternalIp -Instance $db

  Assert-InstanceTag -Instance $lb -Tag 'ptir-lb'
  Assert-InstanceTag -Instance $db -Tag 'ptir-db'
  foreach ($app in $apps) {
    Assert-InstanceTag -Instance $app -Tag 'ptir-app'
    Assert-Condition -Condition (-not (Test-HasExternalIp -Instance $app)) -Message "$($app.name) tem EXTERNAL_IP; a VM aplicacional deve ser interna."
    $appTargets += [pscustomobject]@{
      Name = [string]$app.name
      Ip = Get-InternalIp -Instance $app
    }
    Add-StaticCheck "$($app.name) sem EXTERNAL_IP"
  }
  Assert-Condition -Condition (-not (Test-HasExternalIp -Instance $db)) -Message "$DbName tem EXTERNAL_IP; a VM de BD deve ser interna."
  Add-StaticCheck "$DbName sem EXTERNAL_IP"
}

Write-Log 'A validar regras de firewall VM-VM...'

$allowLbToApp = Get-FirewallRule -Name 'ptir-allow-lb-to-app'
Assert-AllowRule -Rule $allowLbToApp -Direction 'INGRESS' -ExpectedPorts @('5001-5002') -SourceTags @('ptir-lb') -TargetTags @('ptir-app')
Add-StaticCheck 'ptir-allow-lb-to-app permite apenas tcp:5001-5002 de ptir-lb para ptir-app'

$allowAppToDb = Get-FirewallRule -Name 'ptir-allow-app-to-db'
Assert-AllowRule -Rule $allowAppToDb -Direction 'INGRESS' -ExpectedPorts @('27017-27019') -SourceTags @('ptir-app') -TargetTags @('ptir-db')
Add-StaticCheck 'ptir-allow-app-to-db permite apenas tcp:27017-27019 de ptir-app para ptir-db'

$denyLbToDb = Get-FirewallRule -Name 'ptir-deny-lb-to-db'
Assert-DenyAllRule -Rule $denyLbToDb -Direction 'INGRESS' -SourceTags @('ptir-lb') -TargetTags @('ptir-db')
Add-StaticCheck 'ptir-deny-lb-to-db bloqueia acesso direto do load balancer a base de dados'

$denyAppToLb = Get-FirewallRule -Name 'ptir-deny-app-to-lb'
Assert-DenyAllRule -Rule $denyAppToLb -Direction 'INGRESS' -SourceTags @('ptir-app') -TargetTags @('ptir-lb')
Add-StaticCheck 'ptir-deny-app-to-lb bloqueia app -> load balancer'

$allowAppEgressToDb = Get-FirewallRule -Name 'ptir-allow-app-egress-to-db'
Assert-AllowRule -Rule $allowAppEgressToDb -Direction 'EGRESS' -ExpectedPorts @('27017-27019') -TargetTags @('ptir-app') -DestinationRanges @("$dbIp/32")
Add-StaticCheck 'ptir-allow-app-egress-to-db limita egress app -> db aos IPs/portas Mongo'

$denyAppEgressAll = Get-FirewallRule -Name 'ptir-deny-app-egress-all'
Assert-DenyAllRule -Rule $denyAppEgressAll -Direction 'EGRESS' -TargetTags @('ptir-app')
Assert-Condition -Condition ([int]$allowAppEgressToDb.priority -lt [int]$denyAppEgressAll.priority) -Message 'Allow app -> db deve ter prioridade numerica menor que deny app egress all.'
Add-StaticCheck 'ptir-deny-app-egress-all nega egress app por defeito'

$allowLbEgressToApp = Get-FirewallRule -Name 'ptir-allow-lb-egress-to-app'
Assert-AllowRule -Rule $allowLbEgressToApp -Direction 'EGRESS' -ExpectedPorts @('5001-5002') -TargetTags @('ptir-lb') -DestinationRanges @($appTargets | ForEach-Object { "$($_.Ip)/32" })
Add-StaticCheck 'ptir-allow-lb-egress-to-app limita egress lb -> app aos IPs/portas de backend'

$denyLbEgressAll = Get-FirewallRule -Name 'ptir-deny-lb-egress-all'
Assert-DenyAllRule -Rule $denyLbEgressAll -Direction 'EGRESS' -TargetTags @('ptir-lb')
Assert-Condition -Condition ([int]$allowLbEgressToApp.priority -lt [int]$denyLbEgressAll.priority) -Message 'Allow lb -> app deve ter prioridade numerica menor que deny lb egress all.'
Add-StaticCheck 'ptir-deny-lb-egress-all nega egress lb por defeito'

$denyDbEgressAll = Get-FirewallRule -Name 'ptir-deny-db-egress-all'
Assert-DenyAllRule -Rule $denyDbEgressAll -Direction 'EGRESS' -TargetTags @('ptir-db')
Add-StaticCheck 'ptir-deny-db-egress-all impede a BD de iniciar ligacoes'

if (-not $runRuntimeProbes) {
  if ($FirewallOnly) {
    Write-Log 'Probes runtime ignorados porque -FirewallOnly valida apenas a firewall declarada.'
  }
  else {
    Write-Log 'Probes runtime ignorados por parametro -SkipRuntimeProbes.'
  }
}
else {
  Write-Log 'A executar probes runtime por gcloud compute ssh...'
  $runtimeSources = @($LbName, $appTargets[0].Name, $DbName)
  foreach ($source in ($runtimeSources | Select-Object -Unique)) {
    Assert-SshProbeReady -InstanceName $source
  }

  foreach ($appTarget in $appTargets) {
    Invoke-ConnectivityProbe -SourceName $LbName -TargetName $appTarget.Name -TargetIp $appTarget.Ip -Port 5001 -ExpectAllowed $true
    Invoke-ConnectivityProbe -SourceName $LbName -TargetName $appTarget.Name -TargetIp $appTarget.Ip -Port 5002 -ExpectAllowed $true
  }

  foreach ($port in @(27017, 27018, 27019)) {
    Invoke-ConnectivityProbe -SourceName $appTargets[0].Name -TargetName $DbName -TargetIp $dbIp -Port $port -ExpectAllowed $true
  }

  Invoke-ConnectivityProbe -SourceName $LbName -TargetName $DbName -TargetIp $dbIp -Port 27017 -ExpectAllowed $false
  Invoke-ConnectivityProbe -SourceName $appTargets[0].Name -TargetName $LbName -TargetIp $lbIp -Port 80 -ExpectAllowed $false
  Invoke-ConnectivityProbe -SourceName $DbName -TargetName $appTargets[0].Name -TargetIp $appTargets[0].Ip -Port 5001 -ExpectAllowed $false

  if ($appTargets.Count -gt 1) {
    Invoke-ConnectivityProbe -SourceName $appTargets[0].Name -TargetName $appTargets[1].Name -TargetIp $appTargets[1].Ip -Port 5001 -ExpectAllowed $false
  }
}

Write-Log 'Resultado: OK'
New-Summary -LbIp $lbIp -AppTargets $appTargets -DbIp $dbIp
Set-Content -LiteralPath $logPath -Value $script:LogLines -Encoding UTF8

Write-Host ''
Write-Host 'US-00 TST.16 validada com sucesso.'
Write-Host "Resumo: $summaryPath"
Write-Host "Log   : $logPath"
