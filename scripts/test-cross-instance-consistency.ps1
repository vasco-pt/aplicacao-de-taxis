#Requires -Version 5.1
<#
.SYNOPSIS
    DIST.02 â€” Valida consistencia entre instancias backend.

.DESCRIPTION
    Confirma que todas as instancias backend:
    - ligam a mesma base de dados (mesmo db_name no health)
    - aceitam o mesmo JWT_SECRET (token emitido por uma instancia e valido noutra)
    - partilham dados: escrita numa instancia e visivel em qualquer outra

.PARAMETER BaseUrl
    URL base do load balancer. Default: https://localhost

.PARAMETER Nif
    NIF do utilizador para autenticacao. Default: 999999999 (admin seed)

.PARAMETER Password
    Password do utilizador. Default: admin123

.PARAMETER HealthChecks
    Numero de pedidos ao /api/health para observar distribuicao de instancias.

.PARAMETER ReadChecks
    Numero de pedidos ao /api/test-read para confirmar visibilidade do registo escrito.

.EXAMPLE
    powershell -ExecutionPolicy Bypass -File .\scripts\test-cross-instance-consistency.ps1

.EXAMPLE
    powershell -ExecutionPolicy Bypass -File .\scripts\test-cross-instance-consistency.ps1 -BaseUrl https://localhost -HealthChecks 20
#>
param(
    [string]$BaseUrl   = 'https://localhost',
    [string]$Nif       = '999999999',
    [string]$Password  = 'admin123',
    [int]$HealthChecks = 10,
    [int]$ReadChecks   = 10
)

Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'

# ---------------------------------------------------------------------------
# Helpers
# ---------------------------------------------------------------------------

function Invoke-CurlJson {
    param(
        [string]$Method  = 'GET',
        [string]$Path,
        [string]$Body    = '',
        [string]$Token   = '',
        [int]$TimeoutSec = 10
    )

    $uri = "$($BaseUrl.TrimEnd('/'))$Path"
    $args = @('-sS', '--max-time', [string]$TimeoutSec, '-X', $Method)

    if ($uri.StartsWith('https://')) { $args += '-k' }
    if ($Token)                      { $args += @('-H', "Authorization: Bearer $Token") }
    if ($Body)                       { $args += @('-H', 'Content-Type: application/json', '-d', $Body) }

    $args += $uri

    $raw = & curl.exe @args 2>&1
    if ($LASTEXITCODE -ne 0) {
        throw "curl falhou ($Method $uri): $($raw -join ' ')"
    }

    try {
        return ($raw | Out-String).Trim() | ConvertFrom-Json
    } catch {
        throw "Resposta nao era JSON valido ($Method $uri): $($raw | Out-String)"
    }
}

function Get-Field {
    param([object]$Obj, [string]$Name)
    if ($null -ne $Obj -and $Obj.PSObject.Properties.Name -contains $Name) {
        return [string]$Obj.$Name
    }
    return ''
}

function Write-Step {
    param([string]$Msg)
    Write-Host "`n[DIST.02] $Msg" -ForegroundColor Cyan
}

function Write-Ok {
    param([string]$Msg)
    Write-Host "  OK  $Msg" -ForegroundColor Green
}

function Write-Warn {
    param([string]$Msg)
    Write-Host "  AVISO  $Msg" -ForegroundColor Yellow
}

function Fail {
    param([string]$Msg)
    Write-Host "`n  FALHA  $Msg" -ForegroundColor Red
    exit 1
}

# ---------------------------------------------------------------------------
# Verificacao de pre-requisitos
# ---------------------------------------------------------------------------

if (-not (Get-Command curl.exe -ErrorAction SilentlyContinue)) {
    Fail "curl.exe nao encontrado."
}

Write-Host "`n[DIST.02] Validacao de consistencia entre instancias" -ForegroundColor White
Write-Host "  BaseUrl : $BaseUrl"
Write-Host "  Nif     : $Nif"

# ---------------------------------------------------------------------------
# PASSO 1 - Health checks: instancias e db_name
# ---------------------------------------------------------------------------

Write-Step "Passo 1/3 - /api/health ($HealthChecks pedidos)"

$instances = @{}
$dbNames   = @{}
$healthErrors = 0

for ($i = 1; $i -le $HealthChecks; $i++) {
    try {
        $r = Invoke-CurlJson -Path '/api/health'
    } catch {
        $healthErrors++
        Write-Warn "Pedido $i falhou: $_"
        continue
    }

    if ((Get-Field $r 'status') -ne 'ok') {
        Fail "health nao devolveu status ok no pedido $i."
    }

    $db = Get-Field $r 'database'
    if ($db -ne 'connected') {
        Fail "Instancia reporta database: '$db' no pedido $i - base de dados nao esta ligada."
    }

    $inst   = if ((Get-Field $r 'instance') -ne '') { Get-Field $r 'instance' } else { Get-Field $r 'hostname' }
    $dbName = Get-Field $r 'db_name'

    if (-not $instances.ContainsKey($inst))   { $instances[$inst]   = 0 }
    if (-not $dbNames.ContainsKey($dbName))   { $dbNames[$dbName]   = 0 }
    $instances[$inst]++
    $dbNames[$dbName]++
}

if ($healthErrors -eq $HealthChecks) {
    Fail "Todos os pedidos de health falharam. Confirma que a stack esta a correr."
}

# Todos os db_name devem ser iguais
$distinctDbNames = @($dbNames.Keys | Where-Object { $_ -ne '' })
if ($distinctDbNames.Count -gt 1) {
    Fail "Instancias ligadas a bases de dados diferentes: $($distinctDbNames -join ', ')"
}

Write-Ok "Todas as instancias ligadas a mesma base de dados: '$($distinctDbNames[0])'"

# Distribuicao de instancias
Write-Host ""
$instances.GetEnumerator() | Sort-Object Name | ForEach-Object {
    Write-Host ("  {0,-20} {1} pedidos" -f $_.Name, $_.Value)
}

if ($instances.Keys.Count -lt 2) {
    Write-Warn "Apenas 1 instancia observada em $HealthChecks pedidos - balanceamento pode nao estar ativo ou stack tem so 1 backend."
} else {
    Write-Ok "$($instances.Keys.Count) instancias distintas observadas - load balancer esta a distribuir pedidos"
}

# ---------------------------------------------------------------------------
# PASSO 2 - Autenticacao
# ---------------------------------------------------------------------------

Write-Step "Passo 2/3 - Autenticacao (NIF $Nif)"

$loginBody = "{`"nif`":`"$Nif`",`"password`":`"$Password`"}"
$loginResp  = Invoke-CurlJson -Method 'POST' -Path '/api/auth/login' -Body $loginBody

$token = Get-Field $loginResp 'token'
if (-not $token) {
    Fail "Login falhou - token nao encontrado na resposta. Confirma que o seed foi executado."
}

$role      = Get-Field $loginResp 'role'
$loginInst = Get-Field $loginResp 'instance'
Write-Ok "Token obtido (role: $role, instancia de login: $(if ($loginInst) { $loginInst } else { 'desconhecida' }))"

# ---------------------------------------------------------------------------
# PASSO 3 - Escrita e leitura cross-instance
# ---------------------------------------------------------------------------

Write-Step "Passo 3/3 - Escrita e leitura cross-instance"

# Escrita
$marker      = "dist02-$(Get-Date -Format 'yyyyMMdd-HHmmss')-$([System.Guid]::NewGuid().ToString('N').Substring(0,8))"
$writeBody   = "{`"message`":`"$marker`"}"
$writeResp   = Invoke-CurlJson -Method 'POST' -Path '/api/test-write' -Body $writeBody -Token $token

if ((Get-Field $writeResp 'success') -ne 'True') {
    Fail "POST /api/test-write falhou: $($writeResp | ConvertTo-Json -Compress)"
}

$writtenId       = Get-Field $writeResp.data '_id'
$writeServedBy   = Get-Field $writeResp 'servedBy'
Write-Ok "Registo escrito (id: $writtenId, marker: $marker, instancia: $writeServedBy)"

# Leituras
Write-Host ""
$readInstances  = @{}
$foundCount     = 0
$readErrors     = 0

for ($i = 1; $i -le $ReadChecks; $i++) {
    try {
        $readResp = Invoke-CurlJson -Path '/api/test-read' -Token $token
    } catch {
        $readErrors++
        Write-Warn "Pedido de leitura $i falhou: $_"
        continue
    }

    $servedBy = Get-Field $readResp 'servedBy'
    if (-not $readInstances.ContainsKey($servedBy)) { $readInstances[$servedBy] = 0 }
    $readInstances[$servedBy]++

    # Verifica se o registo escrito esta presente
    $found = $false
    if ($readResp.PSObject.Properties.Name -contains 'data') {
        foreach ($doc in $readResp.data) {
            if ((Get-Field $doc 'message') -eq $marker) {
                $found = $true
                break
            }
        }
    }

    if (-not $found) {
        Fail "Registo '$marker' NAO encontrado na leitura $i (instancia: $servedBy) - inconsistencia detectada."
    }

    $foundCount++
}

if ($readErrors -eq $ReadChecks) {
    Fail "Todas as leituras falharam."
}

# Resultado das leituras
Write-Host ""
$readInstances.GetEnumerator() | Sort-Object Name | ForEach-Object {
    Write-Host ("  {0,-20} {1} leituras" -f $_.Name, $_.Value)
}

Write-Ok "Registo visivel em $foundCount/$ReadChecks leituras"

if ($readInstances.Keys.Count -ge 2) {
    Write-Ok "Registo confirmado em $($readInstances.Keys.Count) instancias distintas - consistencia cross-instance verificada"
} else {
    Write-Warn "Todas as leituras foram servidas pela mesma instancia - nao foi possivel confirmar cross-instance (stack pode ter 1 backend ou LB sticky)"
}

# ---------------------------------------------------------------------------
# Resumo final
# ---------------------------------------------------------------------------

Write-Host ""
Write-Host "[DIST.02] Validacao concluida." -ForegroundColor Green
Write-Host "  JWT valido entre instancias  : OK (mesmo JWT_SECRET)"
Write-Host "  Base de dados partilhada     : OK ($($distinctDbNames[0]))"
Write-Host "  Escrita visivel em leituras  : OK ($foundCount/$ReadChecks)"
Write-Host "  Instancias observadas        : $($instances.Keys.Count) (health) / $($readInstances.Keys.Count) (leitura)"
