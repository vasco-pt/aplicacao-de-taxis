# _gcloud_common.ps1
# Funcoes partilhadas pelos scripts de automacao de redes em Google Cloud.
# NAO tem param() nem executa nada no topo: e desenhado para ser dot-sourced:
#
#   . (Join-Path $PSScriptRoot '_gcloud_common.ps1')
#   Initialize-GCloud
#
# Todos os scripts deste diretorio atuam sobre VMs Compute Engine reais via gcloud.
# O Docker local NAO e usado por estes scripts; quando ha containers, eles correm
# DENTRO das VMs cloud e sao manipulados por SSH (IAP).

function Initialize-GCloud {
  $cmd = ''
  foreach ($name in @('gcloud.cmd', 'gcloud')) {
    $obj = Get-Command $name -ErrorAction SilentlyContinue
    if ($null -ne $obj) {
      $src = if ($obj.PSObject.Properties['Source']) { [string]$obj.Source } else { '' }
      $cmd = if ([string]::IsNullOrWhiteSpace($src)) { $name } else { $src }
      break
    }
  }
  if ([string]::IsNullOrWhiteSpace($cmd)) {
    throw "O comando 'gcloud' nao esta disponivel no PATH. Instala a Google Cloud CLI."
  }
  $script:GCloudCommand = $cmd
}

function Resolve-RegionFromZone {
  param([Parameter(Mandatory = $true)][string]$Value)

  if ($Value -match '^(.*)-[a-z]$') {
    return $Matches[1]
  }
  throw "Nao foi possivel inferir a regiao a partir da zone '$Value'. Passa -Region explicitamente."
}

function Invoke-GCloudRaw {
  param([Parameter(Mandatory = $true)][string[]]$Args)

  $previous = $ErrorActionPreference
  $ErrorActionPreference = 'Continue'
  try {
    $output = & $script:GCloudCommand @Args 2>&1
    $exitCode = $LASTEXITCODE
  }
  finally {
    $ErrorActionPreference = $previous
  }

  return [pscustomobject]@{
    ExitCode = $exitCode
    Output   = @($output)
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

function Invoke-GCloudJson {
  param([Parameter(Mandatory = $true)][string[]]$Args)

  $result = Invoke-GCloudRaw -Args ($Args + @('--format=json'))
  if ($result.ExitCode -ne 0) {
    throw "Falha ao executar 'gcloud $($Args -join ' ') --format=json'.`n$($result.Output -join [Environment]::NewLine)"
  }
  # Saltar linhas de aviso/info que o gcloud emite antes do JSON (e.g. "WARNING:", "[environment: ...]")
  $lines = @($result.Output)
  $jsonStart = -1
  for ($i = 0; $i -lt $lines.Count; $i++) {
    if ($lines[$i] -match '^\s*[\[{]') { $jsonStart = $i; break }
  }
  if ($jsonStart -eq -1) { return $null }
  $text = ($lines[$jsonStart..($lines.Count - 1)] | Out-String).Trim()
  if ([string]::IsNullOrWhiteSpace($text)) { return $null }
  return ($text | ConvertFrom-Json)
}

function Test-InstanceExists {
  param(
    [Parameter(Mandatory = $true)][string]$ProjectId,
    [Parameter(Mandatory = $true)][string]$Zone,
    [Parameter(Mandatory = $true)][string]$Name
  )

  $result = Invoke-GCloudRaw -Args @(
    'compute', 'instances', 'describe', $Name,
    "--project=$ProjectId", "--zone=$Zone", '--format=value(name)'
  )
  return ($result.ExitCode -eq 0)
}

function Get-Instance {
  param(
    [Parameter(Mandatory = $true)][string]$ProjectId,
    [Parameter(Mandatory = $true)][string]$Zone,
    [Parameter(Mandatory = $true)][string]$Name
  )

  return Invoke-GCloudJson -Args @(
    'compute', 'instances', 'describe', $Name,
    "--project=$ProjectId", "--zone=$Zone"
  )
}

function Get-InstanceStatus {
  param([Parameter(Mandatory = $true)][object]$Instance)
  if ($Instance.PSObject.Properties.Name -contains 'status') {
    return [string]$Instance.status
  }
  return ''
}

function Get-InstanceInternalIp {
  param([Parameter(Mandatory = $true)][object]$Instance)

  $nic = @($Instance.networkInterfaces) | Select-Object -First 1
  $ip = if ($null -ne $nic -and $nic.PSObject.Properties['networkIP']) { [string]$nic.networkIP } else { '' }
  if ([string]::IsNullOrWhiteSpace($ip)) {
    throw "A instancia '$($Instance.name)' nao tem IP privado na interface principal."
  }
  return $ip
}

function Get-InstanceExternalIp {
  param([Parameter(Mandatory = $true)][object]$Instance)

  foreach ($nic in @($Instance.networkInterfaces)) {
    if (-not $nic.PSObject.Properties['accessConfigs']) { continue }
    foreach ($ac in @($nic.accessConfigs)) {
      $ip = if ($ac.PSObject.Properties['natIP']) { [string]$ac.natIP } else { '' }
      if (-not [string]::IsNullOrWhiteSpace($ip)) { return $ip }
    }
  }
  return ''
}

function Get-AccessConfigName {
  param(
    [Parameter(Mandatory = $true)][object]$Instance,
    [string]$NetworkInterface = 'nic0'
  )

  $nic = @($Instance.networkInterfaces) | Where-Object { $_.name -eq $NetworkInterface } | Select-Object -First 1
  if (-not $nic) {
    $nic = @($Instance.networkInterfaces) | Select-Object -First 1
  }
  $accessCfgs = if ($nic -and $nic.PSObject.Properties['accessConfigs']) { @($nic.accessConfigs) } else { @() }
  $ac = $accessCfgs | Select-Object -First 1
  if ($ac -and -not [string]::IsNullOrWhiteSpace($ac.name)) {
    return [string]$ac.name
  }
  return ''
}

function Get-InstanceMetadataValue {
  param(
    [Parameter(Mandatory = $true)][object]$Instance,
    [Parameter(Mandatory = $true)][string]$Key
  )

  if (-not ($Instance.PSObject.Properties.Name -contains 'metadata') -or $null -eq $Instance.metadata) {
    return ''
  }
  $items = @($Instance.metadata.items)
  $hit = $items | Where-Object { $_.key -eq $Key } | Select-Object -First 1
  if ($hit) {
    return [string]$hit.value
  }
  return ''
}

function New-SshArgs {
  param(
    [Parameter(Mandatory = $true)][string]$ProjectId,
    [Parameter(Mandatory = $true)][string]$Zone,
    [Parameter(Mandatory = $true)][string]$Instance,
    [Parameter(Mandatory = $true)][string]$Command,
    [string]$SshUser = '',
    [switch]$NoIap
  )

  $target = if ([string]::IsNullOrWhiteSpace($SshUser)) { $Instance } else { "${SshUser}@${Instance}" }
  $args = @(
    'compute', 'ssh', $target,
    "--project=$ProjectId", "--zone=$Zone", '--quiet',
    "--command=$Command"
  )
  if (-not $NoIap) {
    $args += '--tunnel-through-iap'
  }
  return $args
}

function Invoke-VmSshRaw {
  param(
    [Parameter(Mandatory = $true)][string]$ProjectId,
    [Parameter(Mandatory = $true)][string]$Zone,
    [Parameter(Mandatory = $true)][string]$Instance,
    [Parameter(Mandatory = $true)][string]$Command,
    [string]$SshUser = '',
    [switch]$NoIap
  )

  return Invoke-GCloudRaw -Args (New-SshArgs -ProjectId $ProjectId -Zone $Zone -Instance $Instance -Command $Command -SshUser $SshUser -NoIap:$NoIap)
}

function Invoke-VmSshChecked {
  param(
    [Parameter(Mandatory = $true)][string]$ProjectId,
    [Parameter(Mandatory = $true)][string]$Zone,
    [Parameter(Mandatory = $true)][string]$Instance,
    [Parameter(Mandatory = $true)][string]$Command,
    [string]$SshUser = '',
    [switch]$NoIap
  )

  $result = Invoke-VmSshRaw -ProjectId $ProjectId -Zone $Zone -Instance $Instance -Command $Command -SshUser $SshUser -NoIap:$NoIap
  if ($result.ExitCode -ne 0) {
    throw "Comando SSH falhou em '$Instance' (exit $($result.ExitCode)):`n$($result.Output -join [Environment]::NewLine)"
  }
  return ($result.Output -join [Environment]::NewLine)
}

function Wait-VmSshReady {
  param(
    [Parameter(Mandatory = $true)][string]$ProjectId,
    [Parameter(Mandatory = $true)][string]$Zone,
    [Parameter(Mandatory = $true)][string]$Instance,
    [string]$SshUser = '',
    [int]$Attempts = 20,
    [int]$DelaySeconds = 6
  )

  for ($i = 1; $i -le $Attempts; $i++) {
    $result = Invoke-VmSshRaw -ProjectId $ProjectId -Zone $Zone -Instance $Instance -Command 'hostname' -SshUser $SshUser
    if ($result.ExitCode -eq 0) {
      return $true
    }
    Write-Host "  SSH ainda nao pronto em $Instance (tentativa $i/$Attempts)..."
    Start-Sleep -Seconds $DelaySeconds
  }
  throw "Nao foi possivel estabelecer SSH com '$Instance' apos $Attempts tentativas."
}

function Start-InstanceIfStopped {
  param(
    [Parameter(Mandatory = $true)][string]$ProjectId,
    [Parameter(Mandatory = $true)][string]$Zone,
    [Parameter(Mandatory = $true)][string]$Name
  )

  $instance = Get-Instance -ProjectId $ProjectId -Zone $Zone -Name $Name
  $status = Get-InstanceStatus -Instance $instance
  if ($status -eq 'RUNNING') {
    Write-Host "VM '$Name' ja esta RUNNING."
    return
  }
  Write-Host "VM '$Name' esta $status. A arrancar..."
  Invoke-GCloud -Args @('compute', 'instances', 'start', $Name, "--project=$ProjectId", "--zone=$Zone") | Out-Null
}

function Assert-Confirmed {
  param(
    [Parameter(Mandatory = $true)][string]$Action,
    [switch]$Force
  )

  if ($Force) {
    Write-Host "Confirmado (-Force): $Action"
    return
  }
  if (-not [Environment]::UserInteractive) {
    throw "A operacao '$Action' precisa de confirmacao. Re-executa com -Force para confirmar em modo nao interativo."
  }
  $answer = Read-Host "Confirmar '$Action'? Escreve 'sim' para continuar"
  if ($answer -ne 'sim') {
    throw 'Operacao cancelada pelo utilizador.'
  }
}

function Get-RepoRoot {
  return (Resolve-Path (Join-Path (Join-Path $PSScriptRoot '..') '..')).Path
}

function Get-StartupScriptPath {
  $scriptsRoot = Join-Path (Get-RepoRoot) 'scripts'
  $candidates = @(
    (Join-Path (Join-Path $scriptsRoot 'setup') 'gcloud-startup.sh'),
    (Join-Path $scriptsRoot 'gcloud-startup.sh')
  )
  foreach ($path in $candidates) {
    if (Test-Path $path) {
      return $path
    }
  }
  throw "Startup script nao encontrado. Caminhos tentados: $($candidates -join '; ')"
}

# Garante que o IP externo de uma VM e reservado (estatico).
# Se a VM tem um IP efemero, reserva-o com o nome indicado.
# Devolve o IP estatico reservado.
function Ensure-ReservedStaticIp {
  param(
    [Parameter(Mandatory = $true)][string]$ProjectId,
    [Parameter(Mandatory = $true)][string]$Region,
    [Parameter(Mandatory = $true)][string]$Name,
    [string]$ExistingIp = ''
  )

  $byName = Invoke-GCloudJson -Args @(
    'compute', 'addresses', 'list',
    "--project=$ProjectId", "--regions=$Region",
    "--filter=name=$Name"
  )
  $byName = @($byName) | Select-Object -First 1
  if ($byName) {
    return [string]$byName.address
  }

  if (-not [string]::IsNullOrWhiteSpace($ExistingIp)) {
    $byIp = Invoke-GCloudJson -Args @(
      'compute', 'addresses', 'list',
      "--project=$ProjectId", "--regions=$Region",
      "--filter=address=$ExistingIp"
    )
    $byIp = @($byIp) | Select-Object -First 1
    if ($byIp) {
      return [string]$byIp.address
    }

    Invoke-GCloud -Args @(
      'compute', 'addresses', 'create', $Name,
      "--project=$ProjectId", "--region=$Region", "--addresses=$ExistingIp"
    ) | Out-Null
    return $ExistingIp
  }

  Invoke-GCloud -Args @(
    'compute', 'addresses', 'create', $Name,
    "--project=$ProjectId", "--region=$Region"
  ) | Out-Null
  $created = Invoke-GCloudJson -Args @(
    'compute', 'addresses', 'list',
    "--project=$ProjectId", "--regions=$Region",
    "--filter=name=$Name"
  )
  $created = @($created) | Select-Object -First 1
  if (-not $created) {
    throw "Nao foi possivel reservar o endereco estatico '$Name' em $Region."
  }
  return [string]$created.address
}
