[CmdletBinding()]
param(
  [Parameter(ValueFromRemainingArguments = $true)]
  [string[]]$RemainingArgs
)

$target = Join-Path $PSScriptRoot 'nginx-lb-fe/restore-lb1.ps1'
& $target @RemainingArgs
exit $LASTEXITCODE
