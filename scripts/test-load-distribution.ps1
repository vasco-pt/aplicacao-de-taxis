param(
  [string]$BaseUrl = 'https://localhost',
  [int]$Requests = 30,
  [int]$MinimumDistinctInstances = 2,
  [int]$MaxSecondsPerRequest = 6
)

Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'

function Require-Command {
  param([Parameter(Mandatory = $true)][string]$Name)

  if (-not (Get-Command $Name -ErrorAction SilentlyContinue)) {
    throw "Comando '$Name' nao encontrado."
  }
}

function Invoke-CurlJson {
  param(
    [Parameter(Mandatory = $true)][string]$Path,
    [int]$TimeoutSeconds = 6
  )

  $uri = "$($BaseUrl.TrimEnd('/'))$Path"
  $arguments = @('-sS', '--max-time', [string]$TimeoutSeconds)
  if ($uri.StartsWith('https://')) {
    $arguments += '-k'
  }
  $arguments += $uri

  $output = & curl.exe @arguments 2>&1
  if ($LASTEXITCODE -ne 0) {
    throw "Pedido falhou: $uri`n$($output -join [Environment]::NewLine)"
  }

  try {
    return (($output | Out-String).Trim() | ConvertFrom-Json)
  }
  catch {
    throw "Resposta nao era JSON valido em $uri.`n$($output -join [Environment]::NewLine)"
  }
}

function Get-ResponseField {
  param(
    [Parameter(Mandatory = $true)][object]$Response,
    [Parameter(Mandatory = $true)][string]$Name
  )

  if ($Response.PSObject.Properties.Name -contains $Name) {
    return [string]$Response.$Name
  }

  return ''
}

function Get-ResponseInstance {
  param([Parameter(Mandatory = $true)][object]$Response)

  $instance = Get-ResponseField -Response $Response -Name 'instance'
  if (-not [string]::IsNullOrWhiteSpace($instance)) {
    return $instance
  }

  $hostname = Get-ResponseField -Response $Response -Name 'hostname'
  if (-not [string]::IsNullOrWhiteSpace($hostname)) {
    return $hostname
  }

  return 'unknown'
}

Require-Command curl.exe

$BaseUrl = $BaseUrl.TrimEnd('/')
$counts = @{}
$samples = @()

Write-Host "[TST.06] A recolher $Requests amostras em $BaseUrl/api/health"

for ($i = 1; $i -le $Requests; $i++) {
  $startedAt = Get-Date
  $response = Invoke-CurlJson -Path '/api/health' -TimeoutSeconds $MaxSecondsPerRequest
  $elapsed = (Get-Date) - $startedAt

  if ($elapsed.TotalSeconds -gt $MaxSecondsPerRequest) {
    throw "Pedido $i demorou $([math]::Round($elapsed.TotalSeconds, 2))s, acima do limite de ${MaxSecondsPerRequest}s."
  }

  if ((Get-ResponseField -Response $response -Name 'status') -ne 'ok') {
    throw "Pedido $i nao devolveu status ok."
  }

  $instance = Get-ResponseInstance -Response $response

  if (-not $counts.ContainsKey($instance)) {
    $counts[$instance] = 0
  }
  $counts[$instance] += 1

  $samples += [pscustomobject]@{
    Request = $i
    Instance = $instance
    Hostname = Get-ResponseField -Response $response -Name 'hostname'
    Seconds = [math]::Round($elapsed.TotalSeconds, 3)
  }
}

if ($counts.Keys.Count -lt $MinimumDistinctInstances) {
  $observed = ($counts.Keys | Sort-Object) -join ', '
  throw "Distribuicao insuficiente: esperadas pelo menos $MinimumDistinctInstances instancias distintas, observadas $($counts.Keys.Count): $observed"
}

Write-Host "[TST.06] Distribuicao observada:"
$counts.GetEnumerator() |
  Sort-Object Name |
  ForEach-Object {
    [pscustomobject]@{
      Instance = $_.Name
      Requests = $_.Value
    }
  } |
  Format-Table -AutoSize

Write-Host '[TST.06] Validado com sucesso.'
