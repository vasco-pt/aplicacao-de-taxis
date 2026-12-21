[CmdletBinding()]
param(
  [Parameter(Mandatory = $true)]
  [string]$ProjectId,

  [Parameter(Mandatory = $true)]
  [string]$Zone,

  [Parameter(Mandatory = $true)]
  [string]$SshUser,

  [string]$BastionName = 'ptir-bastion',
  [string[]]$TargetInstanceNames = @('ptir-lb-1', 'ptir-app-1', 'ptir-app-2', 'ptir-db-1'),
  [string]$KeyName = 'ptir_bastion_vm_key',
  [switch]$SkipBastionSshConfig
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

function Get-InstanceMetadataValue {
  param(
    [Parameter(Mandatory = $true)][object]$Instance,
    [Parameter(Mandatory = $true)][string]$Key
  )

  if (-not $Instance.metadata -or -not $Instance.metadata.items) {
    return ''
  }

  $item = @($Instance.metadata.items | Where-Object { $_.key -eq $Key } | Select-Object -First 1)
  if (-not $item) {
    return ''
  }

  return [string]$item.value
}

function Get-InternalIp {
  param([Parameter(Mandatory = $true)][object]$Instance)

  $networkInterface = @($Instance.networkInterfaces | Select-Object -First 1)
  if (-not $networkInterface -or [string]::IsNullOrWhiteSpace($networkInterface.networkIP)) {
    throw "A instancia '$($Instance.name)' nao tem IP privado na interface principal."
  }

  return [string]$networkInterface.networkIP
}

function Get-BastionPublicKey {
  $remoteCommand = "mkdir -p ~/.ssh && chmod 700 ~/.ssh && (test -f ~/.ssh/$KeyName || ssh-keygen -t ed25519 -f ~/.ssh/$KeyName -N '' -C '$SshUser@$BastionName' >/dev/null) && chmod 600 ~/.ssh/$KeyName && chmod 644 ~/.ssh/$KeyName.pub && cat ~/.ssh/$KeyName.pub"

  $output = Invoke-GCloud -Args @(
    'compute', 'ssh', "${SshUser}@${BastionName}",
    "--project=$ProjectId",
    "--zone=$Zone",
    "--command=$remoteCommand"
  )

  $publicKey = @(
    $output |
      ForEach-Object { [string]$_ } |
      Where-Object { $_ -match '^(ssh-ed25519|ssh-rsa|ecdsa-sha2-nistp[0-9]+)\s+\S+' }
  ) | Select-Object -Last 1

  if ([string]::IsNullOrWhiteSpace($publicKey)) {
    throw "Nao foi possivel obter a chave publica gerada em '$BastionName'."
  }

  return $publicKey.Trim()
}

function Add-PublicKeyToInstance {
  param(
    [Parameter(Mandatory = $true)][string]$Name,
    [Parameter(Mandatory = $true)][string]$PublicKey
  )

  $instance = Get-Instance -Name $Name
  $existingValue = Get-InstanceMetadataValue -Instance $instance -Key 'ssh-keys'
  $existingLines = @(
    $existingValue -split "`r?`n" |
      ForEach-Object { [string]$_ } |
      Where-Object { -not [string]::IsNullOrWhiteSpace($_) }
  )

  $keyBody = ($PublicKey -split '\s+')[1]
  $alreadyConfigured = @($existingLines | Where-Object { $_ -like "*$keyBody*" }).Count -gt 0
  if ($alreadyConfigured) {
    Write-Host "Chave do bastion ja presente em $Name"
    return
  }

  $metadataLine = "${SshUser}:$PublicKey"
  $updatedValue = @($existingLines + $metadataLine) -join [Environment]::NewLine
  $tempFile = New-TemporaryFile

  try {
    $utf8NoBom = [System.Text.UTF8Encoding]::new($false)
    [System.IO.File]::WriteAllText($tempFile.FullName, $updatedValue, $utf8NoBom)
    Invoke-GCloud -Args @(
      'compute', 'instances', 'add-metadata', $Name,
      "--project=$ProjectId",
      "--zone=$Zone",
      "--metadata-from-file=ssh-keys=$($tempFile.FullName)"
    ) | Out-Null
  }
  finally {
    Remove-Item -LiteralPath $tempFile.FullName -Force -ErrorAction SilentlyContinue
  }

  Write-Host "Chave do bastion adicionada a $Name"
}

function Set-BastionSshConfig {
  param([Parameter(Mandatory = $true)][object[]]$Targets)

  $lines = @(
    '# BEGIN PTIR BASTION SSH'
  )

  foreach ($target in $Targets) {
    $lines += @(
      "Host $($target.Name)",
      "  HostName $($target.InternalIp)",
      "  User $SshUser",
      "  IdentityFile ~/.ssh/$KeyName",
      '  IdentitiesOnly yes',
      '  StrictHostKeyChecking accept-new',
      ''
    )
  }

  $lines += '# END PTIR BASTION SSH'
  $configBlock = ($lines -join "`n") + "`n"
  $encodedBlock = [Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes($configBlock))

  $remoteCommand = "mkdir -p ~/.ssh && touch ~/.ssh/config && chmod 600 ~/.ssh/config && sed -i '/^# BEGIN PTIR BASTION SSH`$/,/^# END PTIR BASTION SSH`$/d' ~/.ssh/config && printf '%s' '$encodedBlock' | base64 -d >> ~/.ssh/config && chmod 600 ~/.ssh/config"

  Invoke-GCloud -Args @(
    'compute', 'ssh', "${SshUser}@${BastionName}",
    "--project=$ProjectId",
    "--zone=$Zone",
    "--command=$remoteCommand"
  ) | Out-Null

  Write-Host "Aliases SSH atualizados no bastion: $($Targets.Name -join ', ')"
}

Require-Command gcloud

if ($TargetInstanceNames.Count -eq 0) {
  throw 'Define pelo menos uma VM de destino em -TargetInstanceNames.'
}

Write-Host "[US-00 SEC.08] A preparar chave SSH no bastion $BastionName..."
$publicKey = Get-BastionPublicKey

$targetInfos = @()
foreach ($targetName in $TargetInstanceNames) {
  $targetInstance = Get-Instance -Name $targetName
  $targetInfos += [pscustomobject]@{
    Name = $targetName
    InternalIp = Get-InternalIp -Instance $targetInstance
  }

  Add-PublicKeyToInstance -Name $targetName -PublicKey $publicKey
}

if (-not $SkipBastionSshConfig) {
  Set-BastionSshConfig -Targets $targetInfos
}

Write-Host ''
Write-Host 'SEC.08 validado: chave publica do bastion configurada nas VMs de destino.'
Write-Host "Chave privada no bastion: ~/.ssh/$KeyName"
