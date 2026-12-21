[CmdletBinding(SupportsShouldProcess = $true)]
param(
    [Parameter(Mandatory = $true)]
    [string]$ProjectId,

    [Parameter(Mandatory = $true)]
    [string]$Zone,

    [string]$Region,
    [string]$InstanceName = "lb-1",
    [string]$AddressName = "lb-1-static-ip",
    [string]$NetworkInterface = "nic0"
)

Set-StrictMode -Version Latest
$ErrorActionPreference = "Stop"
if (Get-Variable -Name PSNativeCommandUseErrorActionPreference -ErrorAction SilentlyContinue) {
    $PSNativeCommandUseErrorActionPreference = $false
}
$script:GCloudCommand = (Get-Command 'gcloud.cmd' -ErrorAction SilentlyContinue).Source
if ([string]::IsNullOrWhiteSpace($script:GCloudCommand)) {
    $script:GCloudCommand = (Get-Command 'gcloud' -ErrorAction SilentlyContinue).Source
}

function Resolve-RegionFromZone {
    param(
        [Parameter(Mandatory = $true)]
        [string]$Value
    )

    if ($Value -match "^(.*)-[a-z]$") {
        return $Matches[1]
    }

    throw "Nao foi possivel inferir a regiao a partir da zone '$Value'."
}

function Invoke-GCloud {
    param(
        [Parameter(Mandatory = $true)]
        [string[]]$Args
    )

    $previousErrorActionPreference = $ErrorActionPreference
    $ErrorActionPreference = "Continue"
    try {
        $output = & $script:GCloudCommand @Args 2>&1
        $exitCode = $LASTEXITCODE
    }
    finally {
        $ErrorActionPreference = $previousErrorActionPreference
    }

    if ($exitCode -ne 0) {
        $message = ($output | Out-String).Trim()
        throw "Falha ao executar 'gcloud $($Args -join ' ')'.`n$message"
    }

    return ($output | Out-String).Trim()
}

function Invoke-GCloudJson {
    param(
        [Parameter(Mandatory = $true)]
        [string[]]$Args
    )

    $jsonOutput = Invoke-GCloud -Args $Args
    if ([string]::IsNullOrWhiteSpace($jsonOutput)) {
        return $null
    }

    return $jsonOutput | ConvertFrom-Json
}

function Get-RegionalAddressByName {
    param(
        [Parameter(Mandatory = $true)]
        [string]$Name,
        [Parameter(Mandatory = $true)]
        [string]$Project,
        [Parameter(Mandatory = $true)]
        [string]$AddressRegion
    )

    $addresses = Invoke-GCloudJson -Args @(
        "compute", "addresses", "list",
        "--project=$Project",
        "--regions=$AddressRegion",
        "--filter=name=$Name",
        "--format=json"
    )

    return @($addresses) | Select-Object -First 1
}

function Get-RegionalAddressByIp {
    param(
        [Parameter(Mandatory = $true)]
        [string]$Ip,
        [Parameter(Mandatory = $true)]
        [string]$Project,
        [Parameter(Mandatory = $true)]
        [string]$AddressRegion
    )

    $addresses = Invoke-GCloudJson -Args @(
        "compute", "addresses", "list",
        "--project=$Project",
        "--regions=$AddressRegion",
        "--filter=address=$Ip",
        "--format=json"
    )

    return @($addresses) | Select-Object -First 1
}

if (-not $Region) {
    $Region = Resolve-RegionFromZone -Value $Zone
}

if (-not (Get-Command gcloud -ErrorAction SilentlyContinue)) {
    throw "O comando 'gcloud' nao esta disponivel no PATH."
}

Write-Host "A validar a VM '$InstanceName' no projeto '$ProjectId'..."

$instance = Invoke-GCloudJson -Args @(
    "compute", "instances", "describe", $InstanceName,
    "--project=$ProjectId",
    "--zone=$Zone",
    "--format=json"
)

$networkAdapter = @($instance.networkInterfaces | Where-Object { $_.name -eq $NetworkInterface }) | Select-Object -First 1
if (-not $networkAdapter) {
    throw "A interface '$NetworkInterface' nao existe na VM '$InstanceName'."
}

$accessConfig = @($networkAdapter.accessConfigs) | Select-Object -First 1
$currentIp = $null
if ($accessConfig) {
    $currentIp = $accessConfig.natIP
}

if ($currentIp) {
    Write-Host "IP externo atual de '$InstanceName': $currentIp"
} else {
    Write-Host "A VM '$InstanceName' nao tem IP externo associado neste momento."
}

$addressByName = Get-RegionalAddressByName -Name $AddressName -Project $ProjectId -AddressRegion $Region
$addressByCurrentIp = $null
if ($currentIp) {
    $addressByCurrentIp = Get-RegionalAddressByIp -Ip $currentIp -Project $ProjectId -AddressRegion $Region
}

if ($addressByCurrentIp) {
    Write-Host "O IP $currentIp ja esta reservado de forma estatica com o nome '$($addressByCurrentIp.name)'."
    Write-Host "Tarefa concluida sem alteracoes."
    return
}

if ($currentIp) {
    if ($addressByName -and $addressByName.address -ne $currentIp) {
        throw "Ja existe um endereco reservado chamado '$AddressName' com o IP $($addressByName.address), diferente do IP atual $currentIp. Evitei trocar o endereco publico automaticamente."
    }

    if (-not $addressByName) {
        if ($PSCmdlet.ShouldProcess($InstanceName, "Reservar o IP efemero $currentIp como estatico com o nome '$AddressName'")) {
            Invoke-GCloud -Args @(
                "compute", "addresses", "create", $AddressName,
                "--project=$ProjectId",
                "--region=$Region",
                "--addresses=$currentIp"
            ) | Out-Null
        }
    }

    Write-Host "IP externo fixo garantido para '$InstanceName': $currentIp"
    return
}

if (-not $addressByName) {
    if ($PSCmdlet.ShouldProcess($InstanceName, "Criar um novo IP externo estatico regional '$AddressName' em $Region")) {
        Invoke-GCloud -Args @(
            "compute", "addresses", "create", $AddressName,
            "--project=$ProjectId",
            "--region=$Region"
        ) | Out-Null
    }

    $addressByName = Get-RegionalAddressByName -Name $AddressName -Project $ProjectId -AddressRegion $Region
}

if (-not $addressByName) {
    throw "Nao foi possivel obter o endereco reservado '$AddressName' na regiao '$Region'."
}

$reservedIp = $addressByName.address

if ($PSCmdlet.ShouldProcess($InstanceName, "Associar o IP estatico $reservedIp a '$NetworkInterface'")) {
    Invoke-GCloud -Args @(
        "compute", "instances", "add-access-config", $InstanceName,
        "--project=$ProjectId",
        "--zone=$Zone",
        "--network-interface=$NetworkInterface",
        "--address=$reservedIp"
    ) | Out-Null
}

Write-Host "IP externo fixo atribuido ao load balancer principal:"
Write-Host "  instancia : $InstanceName"
Write-Host "  regiao    : $Region"
Write-Host "  endereco  : $reservedIp"
