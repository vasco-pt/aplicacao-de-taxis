param(
  [string]$ApiUrl = 'https://localhost/api/passengers',
  [int]$TimeoutSeconds = 90,
  [int]$PollIntervalSeconds = 2
)

Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'

$projectRoot = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
$mongoServices = @('mongo-primary', 'mongo-backup')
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
  } finally {
    Pop-Location
  }

  return [pscustomobject]@{
    Output = @($output)
    ExitCode = $exitCode
  }
}

function Get-MongoHello {
  param(
    [Parameter(Mandatory = $true)]
    [string]$Service
  )

  $result = Invoke-DockerCompose -Arguments @(
    'exec', '-T', $Service,
    'mongosh', '--quiet', '--eval',
    'JSON.stringify({me:db.hello().me,primary:db.hello().primary,isWritablePrimary:db.hello().isWritablePrimary,secondary:db.hello().secondary})'
  )

  if ($result.ExitCode -ne 0) {
    throw "Falha ao obter estado do replica set em $Service. Saida: $($result.Output -join ' ')"
  }

  $jsonLine = $result.Output |
    Where-Object { $_ -match '^\s*\{.*\}\s*$' } |
    Select-Object -Last 1

  if (-not $jsonLine) {
    throw "Nao foi possivel extrair JSON valido do estado de $Service."
  }

  $hello = $jsonLine | ConvertFrom-Json

  return [pscustomobject]@{
    Service = $Service
    Me = $hello.me
    Primary = $hello.primary
    IsWritablePrimary = [bool]$hello.isWritablePrimary
    Secondary = [bool]$hello.secondary
  }
}

function Get-ReplicaSetState {
  return $mongoServices | ForEach-Object { Get-MongoHello -Service $_ }
}

function Get-PrimaryNode {
  param(
    [Parameter(Mandatory = $true)]
    [object[]]$States
  )

  return $States | Where-Object { $_.IsWritablePrimary } | Select-Object -First 1
}

function Invoke-AppProbe {
  param(
    [Parameter(Mandatory = $true)]
    [string]$Url
  )

  $output = & curl.exe -ksS $Url 2>&1
  $exitCode = $LASTEXITCODE

  if ($exitCode -ne 0) {
    throw "Falha ao validar a aplicacao em $Url. Saida: $($output -join ' ')"
  }

  return ($output | Out-String).Trim()
}

Write-Host 'A validar o estado atual do replica set...'
$stateBefore = Get-ReplicaSetState
$primaryBefore = Get-PrimaryNode -States $stateBefore

if (-not $primaryBefore) {
  throw 'Nao foi encontrado nenhum no primario no replica set.'
}

$secondaryBefore = $stateBefore | Where-Object { $_.Service -ne $primaryBefore.Service } | Select-Object -First 1

if (-not $secondaryBefore) {
  throw 'Nao foi encontrado nenhum no secundario no replica set.'
}

Write-Host "Primario atual: $($primaryBefore.Service) ($($primaryBefore.Me))"
Write-Host "Secundario atual: $($secondaryBefore.Service) ($($secondaryBefore.Me))"

$probeBefore = Invoke-AppProbe -Url $ApiUrl
Write-Host "Resposta da aplicacao antes do failover: $probeBefore"

Write-Host "A forcar step-down em $($primaryBefore.Service)..."
$stepDownResult = Invoke-DockerCompose -Arguments @(
  'exec', '-T', $primaryBefore.Service,
  'mongosh', '--quiet', '--eval',
  'db.adminCommand({ replSetStepDown: 60, force: true })'
)

if ($stepDownResult.Output.Count -gt 0) {
  Write-Host 'Saida do step-down:'
  $stepDownResult.Output | ForEach-Object { Write-Host $_ }
}

Write-Host 'A aguardar promocao do no redundante...'
$deadline = (Get-Date).AddSeconds($TimeoutSeconds)
$stateAfter = $null
$primaryAfter = $null

while ((Get-Date) -lt $deadline) {
  Start-Sleep -Seconds $PollIntervalSeconds

  try {
    $candidateState = Get-ReplicaSetState
    $candidatePrimary = Get-PrimaryNode -States $candidateState
  } catch {
    continue
  }

  if ($candidatePrimary -and $candidatePrimary.Service -ne $primaryBefore.Service) {
    $stateAfter = $candidateState
    $primaryAfter = $candidatePrimary
    break
  }
}

if (-not $primaryAfter) {
  throw "Failover nao observado ao fim de $TimeoutSeconds segundos."
}

$probeAfter = Invoke-AppProbe -Url $ApiUrl

Write-Host "Novo primario: $($primaryAfter.Service) ($($primaryAfter.Me))"
Write-Host "Resposta da aplicacao depois do failover: $probeAfter"
Write-Host ''
Write-Host 'Estado do replica set apos o failover:'
$stateAfter | Format-Table Service, Me, Primary, IsWritablePrimary, Secondary -AutoSize

if ($probeAfter -ne $probeBefore) {
  Write-Warning 'A resposta da aplicacao mudou apos o failover. Confirmar se a alteracao era esperada.'
}

Write-Host ''
Write-Host 'US-00 TST.02 validada com sucesso.'
