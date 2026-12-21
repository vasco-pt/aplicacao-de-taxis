[CmdletBinding()]
param(
  [Parameter(ValueFromRemainingArguments = $true)]
  [string[]]$RemainingArgs
)

$target = Join-Path $PSScriptRoot 'nginx-lb-fe/promote-lb2.ps1'
& $target @RemainingArgs
exit $LASTEXITCODE
