param(
  [int]$Days = 365,
  [string]$CertDir = (Join-Path $PSScriptRoot '..\nginx\certs'),
  [string[]]$DnsNames = @('localhost', 'taxi.test')
)

$ErrorActionPreference = 'Stop'

$resolvedCertDir = $ExecutionContext.SessionState.Path.GetUnresolvedProviderPathFromPSPath($CertDir)
New-Item -ItemType Directory -Force -Path $resolvedCertDir | Out-Null

$normalizedDnsNames = @(
  foreach ($name in $DnsNames) {
    $name -split ',' | Where-Object { -not [string]::IsNullOrWhiteSpace($_) } | ForEach-Object { $_.Trim() }
  }
)
if ($normalizedDnsNames.Count -eq 0) {
  $normalizedDnsNames = @('localhost')
}

$fullchainPath = Join-Path $resolvedCertDir 'fullchain.pem'
$privkeyPath = Join-Path $resolvedCertDir 'privkey.pem'
$primaryDnsName = $normalizedDnsNames | Select-Object -First 1
$subject = "/C=PT/ST=Lisbon/L=Lisbon/O=FCUL/OU=DI/CN=$primaryDnsName"
$san = ((($normalizedDnsNames | ForEach-Object { "DNS:$($_)" }) + 'IP:127.0.0.1') -join ',')

function Find-OpenSsl {
  $command = Get-Command 'openssl' -ErrorAction SilentlyContinue
  if ($command) {
    return $command.Source
  }

  $candidates = @(
    'C:\Program Files\Git\usr\bin\openssl.exe',
    'C:\Program Files (x86)\Git\usr\bin\openssl.exe'
  )

  foreach ($candidate in $candidates) {
    if (Test-Path $candidate) {
      return $candidate
    }
  }

  return $null
}

function Test-DockerDaemon {
  if (-not (Get-Command 'docker' -ErrorAction SilentlyContinue)) {
    return $false
  }

  docker info *> $null
  return ($LASTEXITCODE -eq 0)
}

$openSsl = Find-OpenSsl

if ($openSsl) {
  & $openSsl req -x509 -nodes -days $Days -newkey rsa:2048 `
    -keyout $privkeyPath `
    -out $fullchainPath `
    -subj $subject `
    -addext "subjectAltName=$san" `
    -addext 'keyUsage=digitalSignature,keyEncipherment' `
    -addext 'extendedKeyUsage=serverAuth'
}
elseif (Test-DockerDaemon) {
  docker run --rm `
    -v "${resolvedCertDir}:/certs" `
    nginx:1.25-alpine `
    sh -c "openssl req -x509 -nodes -days $Days -newkey rsa:2048 -keyout /certs/privkey.pem -out /certs/fullchain.pem -subj '$subject' -addext 'subjectAltName=$san' -addext 'keyUsage=digitalSignature,keyEncipherment' -addext 'extendedKeyUsage=serverAuth'"
}
else {
  throw 'Nao foi encontrado OpenSSL nem Docker ativo para gerar o certificado local.'
}

if (!(Test-Path $fullchainPath) -or !(Test-Path $privkeyPath)) {
  throw 'A geracao do certificado terminou sem criar fullchain.pem e privkey.pem.'
}

Write-Host "Certificado TLS local criado em $resolvedCertDir"
Write-Host "DNS SAN: $($normalizedDnsNames -join ', ')"
