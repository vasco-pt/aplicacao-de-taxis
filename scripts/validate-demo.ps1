param(
  [string]$BaseUrl = 'http://localhost:5000',
  [string]$AdminNif = '999999999',
  [string]$AdminPassword = 'admin123',
  [string]$DriverNif = '123456789',
  [string]$DriverPassword = 'carlos123',
  [switch]$SkipCertificateCheck
)

$ErrorActionPreference = 'Stop'
$supportsSkipCertificateCheck = (Get-Command Invoke-RestMethod).Parameters.ContainsKey('SkipCertificateCheck')

if ($BaseUrl.StartsWith('https://')) {
  [System.Net.ServicePointManager]::SecurityProtocol = [System.Net.SecurityProtocolType]::Tls12
}

if ($SkipCertificateCheck -and -not $supportsSkipCertificateCheck) {
  [System.Net.ServicePointManager]::ServerCertificateValidationCallback = { $true }
}

function Invoke-DemoCurlRequest {
  param(
    [Parameter(Mandatory = $true)]
    [string]$Method,
    [Parameter(Mandatory = $true)]
    [string]$Uri,
    [object]$Body,
    [hashtable]$Headers = @{}
  )

  if (-not (Get-Command curl.exe -ErrorAction SilentlyContinue)) {
    throw "Invoke-RestMethod falhou e curl.exe nao esta disponivel para fallback HTTPS."
  }

  $arguments = @('-ksS', '-X', $Method)

  foreach ($headerName in $Headers.Keys) {
    $arguments += @('-H', "$($headerName): $($Headers[$headerName])")
  }

  if ($null -ne $Body) {
    $arguments += @('-H', 'Content-Type: application/json')
    $arguments += @('--data-binary', ($Body | ConvertTo-Json -Depth 10))
  }

  $arguments += $Uri

  $output = & curl.exe @arguments 2>&1
  if ($LASTEXITCODE -ne 0) {
    throw "Falha no fallback curl para $Uri. Saida: $($output -join ' ')"
  }

  $raw = ($output | Out-String).Trim()
  if ([string]::IsNullOrWhiteSpace($raw)) {
    return $null
  }

  try {
    return $raw | ConvertFrom-Json
  }
  catch {
    return $raw
  }
}

function Invoke-DemoRequest {
  param(
    [Parameter(Mandatory = $true)]
    [string]$Method,
    [Parameter(Mandatory = $true)]
    [string]$Path,
    [object]$Body,
    [hashtable]$Headers = @{}
  )

  $uri = "$BaseUrl$Path"
  $params = @{
    Method = $Method
    Uri = $uri
    Headers = $Headers
  }

  if ($null -ne $Body) {
    $params.Body = ($Body | ConvertTo-Json -Depth 10)
    $params.ContentType = 'application/json'
  }

  if ($SkipCertificateCheck -and $supportsSkipCertificateCheck) {
    $params.SkipCertificateCheck = $true
  }

  try {
    Invoke-RestMethod @params
  }
  catch {
    if ($SkipCertificateCheck -and $uri.StartsWith('https://')) {
      return Invoke-DemoCurlRequest -Method $Method -Uri $uri -Body $Body -Headers $Headers
    }

    throw
  }
}

function Assert-DemoCondition {
  param(
    [bool]$Condition,
    [string]$Message
  )

  if (-not $Condition) {
    throw $Message
  }
}

function Write-Step {
  param([string]$Message)
  Write-Host "[US-00 DEMO.01] $Message"
}

$BaseUrl = $BaseUrl.TrimEnd('/')

Write-Step "A validar API em $BaseUrl"
$health = Invoke-DemoRequest -Method 'GET' -Path '/api/health'
Assert-DemoCondition ($health.status -eq 'ok') 'GET /api/health nao devolveu status ok.'
Assert-DemoCondition ([string]::IsNullOrWhiteSpace($health.database) -eq $false) 'GET /api/health nao indicou o estado da base de dados.'

Write-Step "A validar login admin seeded"
$adminLogin = Invoke-DemoRequest -Method 'POST' -Path '/api/auth/login' -Body @{
  nif = $AdminNif
  password = $AdminPassword
}
Assert-DemoCondition ([string]::IsNullOrWhiteSpace($adminLogin.token) -eq $false) 'Login admin nao devolveu token.'
Assert-DemoCondition ($adminLogin.user.role -eq 'admin') 'Login admin nao devolveu role admin.'

$authHeaders = @{
  Authorization = "Bearer $($adminLogin.token)"
}

Write-Step "A validar token admin em /api/auth/me"
$me = Invoke-DemoRequest -Method 'GET' -Path '/api/auth/me' -Headers $authHeaders
Assert-DemoCondition ($me.user.nif -eq $AdminNif) 'GET /api/auth/me nao confirmou o admin autenticado.'
Assert-DemoCondition ($me.user.role -eq 'admin') 'GET /api/auth/me nao confirmou role admin.'

Write-Step "A validar rotas protegidas usadas pela consola"
$protectedRoutes = @('/api/drivers', '/api/passengers', '/api/taxis', '/api/rides')
foreach ($route in $protectedRoutes) {
  $result = Invoke-DemoRequest -Method 'GET' -Path $route -Headers $authHeaders
  Assert-DemoCondition ($null -ne $result) "$route nao devolveu resposta JSON."
  $resultCount = @($result).Count
  Write-Step "$route validada com $resultCount registo(s)"
}

Write-Step "A validar login de motorista comum"
$driverLogin = Invoke-DemoRequest -Method 'POST' -Path '/api/auth/login' -Body @{
  nif = $DriverNif
  password = $DriverPassword
}
Assert-DemoCondition ([string]::IsNullOrWhiteSpace($driverLogin.token) -eq $false) 'Login de motorista nao devolveu token.'
Assert-DemoCondition ($driverLogin.user.role -ne 'admin') 'Motorista comum apareceu indevidamente como admin.'

Write-Step 'US-00 DEMO.01 validada com sucesso.'
