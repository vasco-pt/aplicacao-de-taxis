param(
  [int]$Days = 365,
  [string]$CertDir = (Join-Path $PSScriptRoot '..\lb\nginx\certs'),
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
$DnsNames = $normalizedDnsNames

$fullchainPath = Join-Path $resolvedCertDir 'fullchain.pem'
$privkeyPath = Join-Path $resolvedCertDir 'privkey.pem'
$primaryDnsName = ($DnsNames | Where-Object { -not [string]::IsNullOrWhiteSpace($_) } | Select-Object -First 1)
if ([string]::IsNullOrWhiteSpace($primaryDnsName)) {
  $primaryDnsName = 'localhost'
}
$subject = "/C=PT/ST=Lisbon/L=Lisbon/O=FCUL/OU=DI/CN=$primaryDnsName"
$dnsSan = ($DnsNames | Where-Object { -not [string]::IsNullOrWhiteSpace($_) } | ForEach-Object { "DNS:$($_.Trim())" })
$san = (($dnsSan + 'IP:127.0.0.1') -join ',')

function Test-Command {
  param([string]$Name)
  return [bool](Get-Command $Name -ErrorAction SilentlyContinue)
}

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
  if (!(Test-Command 'docker')) {
    return $false
  }

  docker info *> $null
  return ($LASTEXITCODE -eq 0)
}

function Test-DotNetSdk {
  if (!(Test-Command 'dotnet')) {
    return $false
  }

  $sdks = dotnet --list-sdks 2>$null
  return ($LASTEXITCODE -eq 0 -and $sdks)
}

function Invoke-OpenSsl {
  param([string]$OpenSslCommand)

  & $OpenSslCommand req -x509 -nodes -days $Days -newkey rsa:2048 `
    -keyout $privkeyPath `
    -out $fullchainPath `
    -subj $subject `
    -addext "subjectAltName=$san" `
    -addext 'keyUsage=digitalSignature,keyEncipherment' `
    -addext 'extendedKeyUsage=serverAuth'
}

$openSsl = Find-OpenSsl

if ($openSsl) {
  Invoke-OpenSsl -OpenSslCommand $openSsl
}
elseif (Test-DockerDaemon) {
  docker run --rm `
    -v "${resolvedCertDir}:/certs" `
    nginx:1.25-alpine `
    sh -c "openssl req -x509 -nodes -days $Days -newkey rsa:2048 -keyout /certs/privkey.pem -out /certs/fullchain.pem -subj '$subject' -addext 'subjectAltName=$san' -addext 'keyUsage=digitalSignature,keyEncipherment' -addext 'extendedKeyUsage=serverAuth'"
}
elseif (Test-DotNetSdk) {
  $tempDir = Join-Path ([System.IO.Path]::GetTempPath()) ("ptir-tls-" + [System.Guid]::NewGuid().ToString('N'))
  New-Item -ItemType Directory -Force -Path $tempDir | Out-Null

  try {
    Push-Location $tempDir
    dotnet new console --framework net8.0 --force | Out-Null

    $program = @'
using System;
using System.IO;
using System.Net;
using System.Security.Cryptography;
using System.Security.Cryptography.X509Certificates;

static string ToPem(string label, byte[] der)
{
    var base64 = Convert.ToBase64String(der);
    using var writer = new StringWriter();
    writer.WriteLine($"-----BEGIN {label}-----");
    for (var i = 0; i < base64.Length; i += 64)
    {
        writer.WriteLine(base64.Substring(i, Math.Min(64, base64.Length - i)));
    }
    writer.WriteLine($"-----END {label}-----");
    return writer.ToString();
}

var certDir = args[0];
var days = int.Parse(args[1]);
var dnsNames = args[2].Split(',', StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries);
var commonName = dnsNames.Length > 0 ? dnsNames[0] : "localhost";

using var rsa = RSA.Create(2048);
var request = new CertificateRequest(
    $"CN={commonName}, OU=DI, O=FCUL, L=Lisbon, S=Lisbon, C=PT",
    rsa,
    HashAlgorithmName.SHA256,
    RSASignaturePadding.Pkcs1);

var san = new SubjectAlternativeNameBuilder();
foreach (var dnsName in dnsNames)
{
    san.AddDnsName(dnsName);
}
san.AddIpAddress(IPAddress.Parse("127.0.0.1"));

request.CertificateExtensions.Add(san.Build());
request.CertificateExtensions.Add(new X509KeyUsageExtension(
    X509KeyUsageFlags.DigitalSignature | X509KeyUsageFlags.KeyEncipherment,
    critical: true));
request.CertificateExtensions.Add(new X509EnhancedKeyUsageExtension(
    new OidCollection { new Oid("1.3.6.1.5.5.7.3.1") },
    critical: true));

using var cert = request.CreateSelfSigned(
    DateTimeOffset.UtcNow.AddMinutes(-5),
    DateTimeOffset.UtcNow.AddDays(days));

Directory.CreateDirectory(certDir);
File.WriteAllText(Path.Combine(certDir, "fullchain.pem"), ToPem("CERTIFICATE", cert.Export(X509ContentType.Cert)));
File.WriteAllText(Path.Combine(certDir, "privkey.pem"), ToPem("PRIVATE KEY", rsa.ExportPkcs8PrivateKey()));
'@

    Set-Content -Path (Join-Path $tempDir 'Program.cs') -Value $program -Encoding UTF8
    dotnet run -- $resolvedCertDir $Days ($DnsNames -join ',') | Out-Null
  }
  finally {
    Pop-Location
    Remove-Item -Recurse -Force -Path $tempDir -ErrorAction SilentlyContinue
  }
}
else {
  throw 'Nao foi encontrado OpenSSL, Docker ativo ou .NET SDK para gerar o certificado local.'
}

if (!(Test-Path $fullchainPath) -or !(Test-Path $privkeyPath)) {
  throw 'A geracao do certificado terminou sem criar fullchain.pem e privkey.pem.'
}

Write-Host "Certificado TLS local criado em $resolvedCertDir"
Write-Host "DNS SAN: $($DnsNames -join ', ')"
Write-Host 'Ficheiros: fullchain.pem e privkey.pem'
