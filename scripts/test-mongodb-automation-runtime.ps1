param(
  [switch]$ResetMongoContainers,
  [switch]$SkipAppProbe,
  [switch]$AllowBackendContainerProbe = $true,
  [string]$AppHealthUrl = 'https://localhost/api/health',
  [string]$OutputDir = 'test-results\mongodb-runtime',
  [int]$TimeoutSeconds = 120,
  [int]$PollIntervalSeconds = 3,
  [switch]$DryRun
)

Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'

$MongoDataNodes = @('mongo-primary', 'mongo-backup')
$MongoContainers = @('mongo-primary', 'mongo-backup', 'mongo-arbiter', 'mongo-init')
$BackendProbeContainer = 'backend-1'

function Get-RepoRoot {
  $scriptDir = Split-Path -Parent $PSCommandPath
  return (Resolve-Path (Join-Path $scriptDir '..')).Path
}

function Get-GitBash {
  $candidates = @(
    'C:\Program Files\Git\bin\bash.exe',
    'C:\Program Files\Git\usr\bin\bash.exe',
    'C:\Program Files (x86)\Git\bin\bash.exe'
  )

  foreach ($candidate in $candidates) {
    if (Test-Path $candidate) {
      return $candidate
    }
  }

  $bash = Get-Command bash -ErrorAction SilentlyContinue
  if ($bash) {
    return $bash.Source
  }

  throw 'Nao foi encontrado bash. Instala Git for Windows ou executa os scripts .sh num ambiente Linux/WSL valido.'
}

function Format-CommandPreview {
  param(
    [Parameter(Mandatory = $true)][string]$Executable,
    [Parameter(Mandatory = $true)][string[]]$Arguments
  )

  $previewArgs = $Arguments | ForEach-Object {
    if ($_ -match '\s') {
      return "`"$_`""
    }

    return $_
  }

  return "$Executable $($previewArgs -join ' ')"
}

function Write-Log {
  param([Parameter(Mandatory = $true)][string]$Message)

  $line = "[{0}] {1}" -f (Get-Date -Format 'HH:mm:ss'), $Message
  Write-Host $line
  Add-Content -LiteralPath $script:LogPath -Value $line
}

function Invoke-LoggedCommand {
  param(
    [Parameter(Mandatory = $true)][string]$FilePath,
    [string[]]$Arguments = @(),
    [switch]$AllowFailure
  )

  $preview = Format-CommandPreview -Executable $FilePath -Arguments $Arguments
  Write-Log "CMD> $preview"

  if ($DryRun) {
    return [pscustomobject]@{
      Output = @()
      ExitCode = 0
    }
  }

  $previousErrorActionPreference = $ErrorActionPreference
  try {
    $ErrorActionPreference = 'Continue'
    $output = & $FilePath @Arguments 2>&1
    $exitCode = $LASTEXITCODE
  }
  finally {
    $ErrorActionPreference = $previousErrorActionPreference
  }

  foreach ($line in @($output)) {
    $text = [string]$line
    Write-Host $text
    Add-Content -LiteralPath $script:LogPath -Value $text
  }

  Add-Content -LiteralPath $script:LogPath -Value ("EXIT> {0}" -f $exitCode)

  if ($exitCode -ne 0 -and -not $AllowFailure) {
    throw "Comando falhou com codigo ${exitCode}: $preview"
  }

  return [pscustomobject]@{
    Output = @($output)
    ExitCode = $exitCode
  }
}

function Invoke-Docker {
  param(
    [Parameter(Mandatory = $true)][string[]]$Arguments,
    [switch]$AllowFailure
  )

  return Invoke-LoggedCommand -FilePath 'docker' -Arguments $Arguments -AllowFailure:$AllowFailure
}

function Invoke-DockerCompose {
  param(
    [Parameter(Mandatory = $true)][string[]]$Arguments,
    [switch]$AllowFailure
  )

  $composeArgs = @(
    'compose',
    '-f', (Join-Path $script:ProjectRoot 'docker-compose.networks.yml'),
    '-f', (Join-Path $script:ProjectRoot 'docker-compose.database.yml'),
    '-f', (Join-Path $script:ProjectRoot 'docker-compose.backends.yml')
  )
  $composeArgs += $Arguments

  return Invoke-Docker -Arguments $composeArgs -AllowFailure:$AllowFailure
}

function Invoke-MongoAutomationScript {
  param([Parameter(Mandatory = $true)][string]$ScriptName)

  $scriptPath = "./scripts/$ScriptName"
  return Invoke-LoggedCommand -FilePath $script:BashPath -Arguments @($scriptPath)
}

function Test-ContainerExists {
  param([Parameter(Mandatory = $true)][string]$Name)

  $previousErrorActionPreference = $ErrorActionPreference
  try {
    $ErrorActionPreference = 'Continue'
    & docker inspect $Name *> $null
    $exitCode = $LASTEXITCODE
  }
  finally {
    $ErrorActionPreference = $previousErrorActionPreference
  }

  return $exitCode -eq 0
}

function Test-ContainerRunning {
  param([Parameter(Mandatory = $true)][string]$Name)

  if (-not (Test-ContainerExists -Name $Name)) {
    return $false
  }

  $previousErrorActionPreference = $ErrorActionPreference
  try {
    $ErrorActionPreference = 'Continue'
    $running = & docker inspect --format '{{.State.Running}}' $Name 2>$null
  }
  finally {
    $ErrorActionPreference = $previousErrorActionPreference
  }

  return [string]$running -eq 'true'
}

function Get-ContainerHealth {
  param([Parameter(Mandatory = $true)][string]$Name)

  if (-not (Test-ContainerExists -Name $Name)) {
    return 'missing'
  }

  $previousErrorActionPreference = $ErrorActionPreference
  try {
    $ErrorActionPreference = 'Continue'
    $health = & docker inspect --format '{{if .State.Health}}{{.State.Health.Status}}{{else}}{{.State.Status}}{{end}}' $Name 2>$null
  }
  finally {
    $ErrorActionPreference = $previousErrorActionPreference
  }

  return [string]$health
}

function Wait-ContainerHealthy {
  param([Parameter(Mandatory = $true)][string]$Name)

  $deadline = (Get-Date).AddSeconds($TimeoutSeconds)
  while ((Get-Date) -lt $deadline) {
    $health = Get-ContainerHealth -Name $Name
    if ($health -eq 'healthy') {
      Write-Log "$Name healthy"
      return
    }
    if ($health -in @('unhealthy', 'dead')) {
      throw "$Name ficou em estado $health."
    }
    Start-Sleep -Seconds $PollIntervalSeconds
  }

  throw "$Name nao ficou healthy em ${TimeoutSeconds}s."
}

function Wait-ContainerRunning {
  param([Parameter(Mandatory = $true)][string]$Name)

  $deadline = (Get-Date).AddSeconds($TimeoutSeconds)
  while ((Get-Date) -lt $deadline) {
    if (Test-ContainerRunning -Name $Name) {
      Write-Log "$Name running"
      return
    }
    Start-Sleep -Seconds $PollIntervalSeconds
  }

  throw "$Name nao ficou running em ${TimeoutSeconds}s."
}

function Invoke-MongoJson {
  param(
    [Parameter(Mandatory = $true)][string]$Container,
    [Parameter(Mandatory = $true)][string]$JavaScript
  )

  $result = Invoke-Docker -Arguments @(
    'exec', $Container,
    'mongosh', '--quiet', '--eval', $JavaScript
  ) -AllowFailure

  if ($result.ExitCode -ne 0) {
    return $null
  }

  $jsonLine = $result.Output |
    Where-Object { [string]$_ -match '^\s*[\{\[].*[\}\]]\s*$' } |
    Select-Object -Last 1

  if (-not $jsonLine) {
    return $null
  }

  try {
    return $jsonLine | ConvertFrom-Json
  }
  catch {
    return $null
  }
}

function Get-MongoHello {
  param([Parameter(Mandatory = $true)][string]$Container)

  if (-not (Test-ContainerRunning -Name $Container)) {
    return $null
  }

  return Invoke-MongoJson -Container $Container -JavaScript 'JSON.stringify(db.hello())'
}

function Get-WritablePrimaryContainer {
  foreach ($container in $MongoDataNodes) {
    $hello = Get-MongoHello -Container $container
    if ($hello -and [bool]$hello.isWritablePrimary) {
      return $container
    }
  }

  return $null
}

function Get-ReplicaStatus {
  foreach ($container in @('mongo-primary', 'mongo-backup', 'mongo-arbiter')) {
    if (-not (Test-ContainerRunning -Name $container)) {
      continue
    }

    $status = Invoke-MongoJson -Container $container -JavaScript @'
try {
  const s = rs.status();
  print(JSON.stringify({
    set: s.set,
    ok: s.ok,
    members: s.members.map((m) => ({
      name: m.name,
      stateStr: m.stateStr,
      health: m.health,
      arbiterOnly: !!m.arbiterOnly
    }))
  }));
} catch (e) {
  print(JSON.stringify({ ok: 0, error: e.message, members: [] }));
}
'@
    if ($status -and $status.ok -eq 1) {
      return $status
    }
  }

  return $null
}

function Wait-ReplicaRoles {
  $deadline = (Get-Date).AddSeconds($TimeoutSeconds)
  while ((Get-Date) -lt $deadline) {
    $status = Get-ReplicaStatus
    if ($status) {
      $states = @($status.members | ForEach-Object { $_.stateStr })
      $hasPrimary = $states -contains 'PRIMARY'
      $hasSecondaryOrBackupPrimary = @($status.members | Where-Object {
        $_.name -like 'mongo-backup:*' -and ($_.stateStr -eq 'SECONDARY' -or $_.stateStr -eq 'PRIMARY')
      }).Count -gt 0
      $hasArbiter = @($status.members | Where-Object {
        $_.name -like 'mongo-arbiter:*' -and $_.stateStr -eq 'ARBITER'
      }).Count -gt 0

      if ($hasPrimary -and $hasSecondaryOrBackupPrimary -and $hasArbiter) {
        Write-Log 'rs0 contem PRIMARY, mongo-backup como membro de dados e ARBITER'
        return $status
      }
    }

    Start-Sleep -Seconds $PollIntervalSeconds
  }

  throw "rs0 nao atingiu PRIMARY/SECONDARY/ARBITER em ${TimeoutSeconds}s."
}

function Wait-BackupWritablePrimary {
  $deadline = (Get-Date).AddSeconds($TimeoutSeconds)
  while ((Get-Date) -lt $deadline) {
    $hello = Get-MongoHello -Container 'mongo-backup'
    if ($hello -and [bool]$hello.isWritablePrimary) {
      Write-Log 'mongo-backup esta writable primary'
      return $hello
    }

    Start-Sleep -Seconds $PollIntervalSeconds
  }

  throw "mongo-backup nao ficou writable primary em ${TimeoutSeconds}s."
}

function Get-MongoVolumeSnapshot {
  $rows = @()

  foreach ($container in $MongoDataNodes) {
    if (-not (Test-ContainerExists -Name $container)) {
      continue
    }

    $previousErrorActionPreference = $ErrorActionPreference
    try {
      $ErrorActionPreference = 'Continue'
      $mountsJson = & docker inspect --format '{{json .Mounts}}' $container 2>$null
      $inspectExitCode = $LASTEXITCODE
    }
    finally {
      $ErrorActionPreference = $previousErrorActionPreference
    }

    if ($inspectExitCode -ne 0 -or -not $mountsJson) {
      continue
    }

    $mounts = $mountsJson | ConvertFrom-Json
    foreach ($mount in @($mounts | Where-Object { $_.Type -eq 'volume' -and $_.Destination -eq '/data/db' })) {
      $previousErrorActionPreference = $ErrorActionPreference
      try {
        $ErrorActionPreference = 'Continue'
        $volumeInfoJson = & docker volume inspect $mount.Name --format '{{json .}}' 2>$null
        $volumeInspectExitCode = $LASTEXITCODE
      }
      finally {
        $ErrorActionPreference = $previousErrorActionPreference
      }

      $createdAt = ''
      if ($volumeInspectExitCode -eq 0 -and $volumeInfoJson) {
        $createdAt = (($volumeInfoJson | ConvertFrom-Json).CreatedAt)
      }

      $rows += [pscustomobject]@{
        Container = $container
        Volume = $mount.Name
        Destination = $mount.Destination
        CreatedAt = $createdAt
      }
    }
  }

  return @($rows)
}

function Assert-VolumesPreserved {
  param(
    [Parameter(Mandatory = $true)][object[]]$Before,
    [Parameter(Mandatory = $true)][string]$Stage
  )

  $after = Get-MongoVolumeSnapshot
  foreach ($volume in @($Before)) {
    $match = $after | Where-Object {
      $_.Container -eq $volume.Container -and
      $_.Volume -eq $volume.Volume -and
      $_.CreatedAt -eq $volume.CreatedAt
    } | Select-Object -First 1

    if (-not $match) {
      throw "Volume Mongo nao preservado apos ${Stage}: $($volume.Container) -> $($volume.Volume)"
    }
  }

  Write-Log "Volumes Mongo preservados apos ${Stage}"
  return $after
}

function Reset-MongoContainers {
  $existing = @($MongoContainers | Where-Object { Test-ContainerExists -Name $_ })
  if ($existing.Count -eq 0) {
    Write-Log 'Sem containers Mongo existentes para limpar.'
    return
  }

  Write-Log "A remover apenas containers Mongo, sem apagar volumes: $($existing -join ', ')"
  Invoke-Docker -Arguments (@('rm', '-f') + $existing) | Out-Null
}

function Invoke-AppHealthProbe {
  if ($SkipAppProbe) {
    Write-Log 'Prova da aplicacao ignorada por -SkipAppProbe.'
    return 'skipped'
  }

  if (-not [string]::IsNullOrWhiteSpace($AppHealthUrl)) {
    Write-Log "A validar aplicacao via host: $AppHealthUrl"
    $previousErrorActionPreference = $ErrorActionPreference
    try {
      $ErrorActionPreference = 'Continue'
      $curlOutput = & curl.exe -ksS --max-time 10 $AppHealthUrl 2>&1
      $curlExit = $LASTEXITCODE
    }
    finally {
      $ErrorActionPreference = $previousErrorActionPreference
    }
    if ($curlExit -eq 0) {
      $payloadText = ($curlOutput | Out-String).Trim()
      Add-Content -LiteralPath $script:LogPath -Value "APP_HOST> $payloadText"
      try {
        $payload = $payloadText | ConvertFrom-Json
        if (($payload.status -eq 'ok' -or $payload.message -eq 'OK') -and $payload.database -eq 'connected') {
          Write-Log "Aplicacao OK via host: $payloadText"
          return $payloadText
        }
      }
      catch {}
      Write-Log "Host respondeu, mas payload nao comprovou DB connected: $payloadText"
    }
    else {
      Write-Log "Prova via host falhou: $($curlOutput -join ' ')"
    }
  }

  if (-not $AllowBackendContainerProbe) {
    throw 'Prova da aplicacao falhou via host e fallback por container esta desativado.'
  }

  Write-Log "A usar fallback por container $BackendProbeContainer para validar /api/health."
  Invoke-DockerCompose -Arguments @('up', '-d', '--build', '--no-deps', $BackendProbeContainer) | Out-Null
  Wait-ContainerRunning -Name $BackendProbeContainer

  $deadline = (Get-Date).AddSeconds($TimeoutSeconds)
  while ((Get-Date) -lt $deadline) {
    $nodeScript = @'
fetch("http://127.0.0.1:5000/api/health")
  .then(async (response) => {
    const text = await response.text();
    console.log(text);
    process.exit(response.ok ? 0 : 1);
  })
  .catch((error) => {
    console.error(error.message);
    process.exit(1);
  });
'@

    $result = Invoke-Docker -Arguments @('exec', $BackendProbeContainer, 'node', '-e', $nodeScript) -AllowFailure
    if ($result.ExitCode -eq 0) {
      $payloadText = ($result.Output | Out-String).Trim()
      try {
        $payload = $payloadText | ConvertFrom-Json
        if (($payload.status -eq 'ok' -or $payload.message -eq 'OK') -and $payload.database -eq 'connected') {
          Write-Log "Aplicacao OK via ${BackendProbeContainer}: $payloadText"
          return $payloadText
        }
      }
      catch {}
    }

    Start-Sleep -Seconds $PollIntervalSeconds
  }

  throw "Nao foi possivel validar /api/health com database connected em ${TimeoutSeconds}s."
}

function Add-SummarySection {
  param(
    [Parameter(Mandatory = $true)][string]$Title,
    [Parameter(Mandatory = $true)][string]$Body
  )

  $script:SummarySections += [pscustomobject]@{
    Title = $Title
    Body = $Body
  }
}

function Format-ReplicaStatus {
  param([Parameter(Mandatory = $true)][object]$Status)

  $lines = @("Replica set: $($Status.set)")
  foreach ($member in @($Status.members)) {
    $lines += "- $($member.name): $($member.stateStr), health=$($member.health)"
  }
  return ($lines -join [Environment]::NewLine)
}

function Write-Summary {
  $lines = @(
    "# US-00 TST.07 - Evidencia runtime MongoDB",
    "",
    "- Data: $(Get-Date -Format 'yyyy-MM-dd HH:mm:ss')",
    "- Log completo: $script:LogPath",
    "- Reset de containers Mongo: $ResetMongoContainers",
    "- Prova da aplicacao ignorada: $SkipAppProbe",
    ""
  )

  foreach ($section in $script:SummarySections) {
    $lines += "## $($section.Title)"
    $lines += ""
    $lines += $section.Body
    $lines += ""
  }

  Set-Content -LiteralPath $script:SummaryPath -Value $lines
  Write-Log "Resumo Markdown: $script:SummaryPath"
}

function Write-DryRunPlan {
  Write-Log 'Dry run: plano de execucao sem alterar containers.'

  if ($ResetMongoContainers) {
    Write-Log 'DRY> docker rm -f mongo-primary mongo-backup mongo-arbiter mongo-init, apenas se existirem, sem remover volumes'
  }

  Write-Log "DRY> $(Format-CommandPreview -Executable $script:BashPath -Arguments @('./scripts/create_db_primary.sh'))"
  Write-Log 'DRY> validar mongo-primary healthy'
  Write-Log "DRY> $(Format-CommandPreview -Executable $script:BashPath -Arguments @('./scripts/create_db_backup.sh'))"
  Write-Log 'DRY> validar mongo-backup healthy, mongo-arbiter running e rs0 com PRIMARY/SECONDARY/ARBITER'
  Write-Log 'DRY> registar volumes /data/db de mongo-primary e mongo-backup'
  Write-Log "DRY> $(Format-CommandPreview -Executable $script:BashPath -Arguments @('./scripts/kill_db_primary.sh'))"
  Write-Log 'DRY> validar que o primary real foi parado, volumes preservados e novo primary eleito'
  Write-Log "DRY> $(Format-CommandPreview -Executable $script:BashPath -Arguments @('./scripts/promote_db_backup.sh'))"
  Write-Log 'DRY> validar mongo-backup como db.hello().isWritablePrimary'
  if ($SkipAppProbe) {
    Write-Log 'DRY> prova da aplicacao ignorada por -SkipAppProbe'
  }
  else {
    Write-Log "DRY> validar aplicacao em $AppHealthUrl ou fallback por $BackendProbeContainer"
  }

  Add-SummarySection -Title 'Dry run' -Body 'Plano de execucao validado sem alterar containers nem volumes.'
  Write-Summary
}

$script:ProjectRoot = Get-RepoRoot
$script:BashPath = Get-GitBash

if ([System.IO.Path]::IsPathRooted($OutputDir)) {
  $resolvedOutputDir = $OutputDir
}
else {
  $resolvedOutputDir = Join-Path $script:ProjectRoot $OutputDir
}

New-Item -ItemType Directory -Path $resolvedOutputDir -Force | Out-Null

$timestamp = Get-Date -Format 'yyyyMMdd-HHmmss'
$script:LogPath = Join-Path $resolvedOutputDir "mongodb-runtime-$timestamp.log"
$script:SummaryPath = Join-Path $resolvedOutputDir "mongodb-runtime-$timestamp.md"
$script:SummarySections = @()
New-Item -ItemType File -Path $script:LogPath -Force | Out-Null

Push-Location $script:ProjectRoot
try {
  Write-Log 'US-00 TST.07 - validacao runtime dos scripts MongoDB'
  Write-Log "Bash: $script:BashPath"

  if ($DryRun) {
    Write-DryRunPlan
    return
  }

  if (-not (Get-Command docker -ErrorAction SilentlyContinue)) {
    throw "Comando 'docker' nao encontrado."
  }

  Invoke-Docker -Arguments @('version', '--format', '{{.Server.Version}}') | Out-Null

  if ($ResetMongoContainers) {
    Reset-MongoContainers
  }

  Write-Log 'Etapa 1/8: executar create_db_primary.sh'
  Invoke-MongoAutomationScript -ScriptName 'create_db_primary.sh' | Out-Null
  Wait-ContainerHealthy -Name 'mongo-primary'

  Write-Log 'Etapa 2/8: executar create_db_backup.sh'
  Invoke-MongoAutomationScript -ScriptName 'create_db_backup.sh' | Out-Null
  Wait-ContainerHealthy -Name 'mongo-backup'
  Wait-ContainerRunning -Name 'mongo-arbiter'

  $statusAfterCreate = Wait-ReplicaRoles
  Add-SummarySection -Title 'Estado apos criacao do replica set' -Body (Format-ReplicaStatus -Status $statusAfterCreate)

  $volumeBaseline = Get-MongoVolumeSnapshot
  if ($volumeBaseline.Count -lt 2) {
    throw 'Nao foi possivel capturar os volumes /data/db de mongo-primary e mongo-backup.'
  }
  Add-SummarySection -Title 'Volumes Mongo monitorizados' -Body (($volumeBaseline | Format-Table Container, Volume, CreatedAt -AutoSize | Out-String).Trim())

  $primaryBeforeKill = Get-WritablePrimaryContainer
  if (-not $primaryBeforeKill) {
    throw 'Nao foi encontrado writable primary antes de kill_db_primary.sh.'
  }
  Write-Log "Writable primary antes da falha: $primaryBeforeKill"

  Write-Log 'Etapa 3/8: executar kill_db_primary.sh'
  Invoke-MongoAutomationScript -ScriptName 'kill_db_primary.sh' | Out-Null

  if (Test-ContainerRunning -Name $primaryBeforeKill) {
    throw "kill_db_primary.sh nao parou o primary real: $primaryBeforeKill"
  }
  Write-Log "Primary real parado por kill_db_primary.sh: $primaryBeforeKill"

  $volumeAfterKill = Assert-VolumesPreserved -Before $volumeBaseline -Stage 'kill_db_primary.sh'
  $newPrimary = $null
  $deadline = (Get-Date).AddSeconds($TimeoutSeconds)
  while ((Get-Date) -lt $deadline) {
    $candidate = Get-WritablePrimaryContainer
    if ($candidate -and $candidate -ne $primaryBeforeKill) {
      $newPrimary = $candidate
      break
    }
    Start-Sleep -Seconds $PollIntervalSeconds
  }
  if (-not $newPrimary) {
    throw "Nao foi observada eleicao de novo primary em ${TimeoutSeconds}s."
  }
  Write-Log "Novo writable primary apos falha: $newPrimary"

  Write-Log 'Etapa 4/8: executar promote_db_backup.sh'
  Invoke-MongoAutomationScript -ScriptName 'promote_db_backup.sh' | Out-Null
  $backupHello = Wait-BackupWritablePrimary

  $volumeAfterPromote = Assert-VolumesPreserved -Before $volumeAfterKill -Stage 'promote_db_backup.sh'
  $statusAfterPromote = Wait-ReplicaRoles
  Add-SummarySection -Title 'Estado apos promocao do backup' -Body (Format-ReplicaStatus -Status $statusAfterPromote)
  $backupHelloJson = $backupHello | ConvertTo-Json -Depth 10
  $backupHelloBody = @('```json', $backupHelloJson, '```') -join [Environment]::NewLine
  Add-SummarySection -Title 'db.hello() em mongo-backup' -Body $backupHelloBody

  Write-Log 'Etapa 5/8: validar aplicacao'
  $appProbe = Invoke-AppHealthProbe
  $appProbeBody = @('```text', $appProbe, '```') -join [Environment]::NewLine
  Add-SummarySection -Title 'Prova da aplicacao' -Body $appProbeBody

  Invoke-Docker -Arguments @('ps', '-a', '--filter', 'name=mongo', '--format', 'table {{.Names}}\t{{.Status}}') | Out-Null

  Add-SummarySection -Title 'Criterios de aceitacao' -Body @'
- Os 4 scripts terminaram sem erro.
- Os volumes Mongo monitorizados mantiveram o mesmo nome e CreatedAt.
- O replica set manteve quorum com PRIMARY e ARBITER.
- `mongo-backup` ficou observavel como `isWritablePrimary: true`.
- A aplicacao respondeu em `/api/health` com `database: "connected"`.
'@

  Write-Summary
  Write-Log 'US-00 TST.07 validada com sucesso.'
}
finally {
  Pop-Location
}
