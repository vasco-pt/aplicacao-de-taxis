param(
  [string]$ExpectedProjectId = '',
  [string]$ExpectedZone = '',
  [string]$ExpectedRegion = '',
  [string]$ShortcutPath = "$env:USERPROFILE\Desktop\Google Cloud SDK Shell.lnk"
)

$ErrorActionPreference = 'Stop'
$env:CLOUDSDK_COMPONENT_MANAGER_DISABLE_UPDATE_CHECK = '1'

function Write-Check {
  param(
    [string]$Name,
    [string]$Value
  )

  Write-Host "[OK] ${Name}: $Value"
}

function Write-WarningCheck {
  param(
    [string]$Name,
    [string]$Value
  )

  Write-Host "[WARN] ${Name}: $Value"
}

function Invoke-GCloudJson {
  param([string[]]$Arguments)

  $output = & gcloud @Arguments 2>&1
  if ($LASTEXITCODE -ne 0) {
    throw "Falha ao executar 'gcloud $($Arguments -join ' ')'.`n$($output -join [Environment]::NewLine)"
  }

  return ($output | Out-String | ConvertFrom-Json)
}

function Get-OptionalPropertyValue {
  param(
    [object]$Object,
    [string[]]$Path
  )

  $current = $Object
  foreach ($part in $Path) {
    if ($null -eq $current -or -not ($current.PSObject.Properties.Name -contains $part)) {
      return ''
    }

    $current = $current.$part
  }

  if ($null -eq $current) {
    return ''
  }

  return [string]$current
}

$gcloudCommand = Get-Command 'gcloud' -ErrorAction SilentlyContinue
if (-not $gcloudCommand) {
  $gcloudCommand = Get-Command 'gcloud.cmd' -ErrorAction SilentlyContinue
}

if (-not $gcloudCommand) {
  throw "Google Cloud CLI nao esta disponivel no PATH. Abre o atalho Google Cloud SDK Shell ou adiciona o SDK ao PATH."
}

Write-Check 'gcloud no PATH' $gcloudCommand.Source

$version = (& gcloud --version 2>&1)
if ($LASTEXITCODE -ne 0) {
  throw "Nao foi possivel executar 'gcloud --version'."
}
Write-Check 'versao' ($version | Select-Object -First 1)

if (Test-Path $ShortcutPath) {
  $shortcut = (New-Object -ComObject WScript.Shell).CreateShortcut($ShortcutPath)
  Write-Check 'atalho Google Cloud SDK Shell' $ShortcutPath
  Write-Check 'atalho target' $shortcut.TargetPath
}
else {
  Write-WarningCheck 'atalho Google Cloud SDK Shell' "nao encontrado em $ShortcutPath"
}

$config = Invoke-GCloudJson @('config', 'list', '--format=json')
$activeProject = Get-OptionalPropertyValue -Object $config -Path @('core', 'project')
$activeAccount = Get-OptionalPropertyValue -Object $config -Path @('core', 'account')
$activeRegion = Get-OptionalPropertyValue -Object $config -Path @('compute', 'region')
$activeZone = Get-OptionalPropertyValue -Object $config -Path @('compute', 'zone')

if ([string]::IsNullOrWhiteSpace($activeAccount)) {
  throw "Nao existe conta ativa configurada. Executa: gcloud auth login"
}
Write-Check 'conta ativa' $activeAccount

if ([string]::IsNullOrWhiteSpace($activeProject)) {
  throw "Nao existe projeto ativo configurado. Executa: gcloud config set project <PROJECT_ID>"
}
Write-Check 'projeto ativo' $activeProject

if (-not [string]::IsNullOrWhiteSpace($ExpectedProjectId) -and $activeProject -ne $ExpectedProjectId) {
  throw "Projeto ativo inesperado. Atual: $activeProject; esperado: $ExpectedProjectId"
}

if (-not [string]::IsNullOrWhiteSpace($ExpectedRegion)) {
  if ($activeRegion -ne $ExpectedRegion) {
    throw "Regiao ativa inesperada. Atual: $activeRegion; esperada: $ExpectedRegion"
  }
  Write-Check 'regiao ativa' $activeRegion
}
elseif (-not [string]::IsNullOrWhiteSpace($activeRegion)) {
  Write-Check 'regiao ativa' $activeRegion
}
else {
  Write-WarningCheck 'regiao ativa' 'nao configurada'
}

if (-not [string]::IsNullOrWhiteSpace($ExpectedZone)) {
  if ($activeZone -ne $ExpectedZone) {
    throw "Zona ativa inesperada. Atual: $activeZone; esperada: $ExpectedZone"
  }
  Write-Check 'zona ativa' $activeZone
}
elseif (-not [string]::IsNullOrWhiteSpace($activeZone)) {
  Write-Check 'zona ativa' $activeZone
}
else {
  Write-WarningCheck 'zona ativa' 'nao configurada'
}

$authAccounts = Invoke-GCloudJson @('auth', 'list', '--format=json')
$activeAuthAccount = @($authAccounts | Where-Object { $_.status -eq 'ACTIVE' }) | Select-Object -First 1
if (-not $activeAuthAccount) {
  throw "Nenhuma conta aparece como ACTIVE em 'gcloud auth list'."
}
Write-Check 'auth active' $activeAuthAccount.account

Write-Host 'Google Cloud CLI validada para os scripts do projeto.'
