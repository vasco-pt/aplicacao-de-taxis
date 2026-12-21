[CmdletBinding()]
param(
  [Parameter(ValueFromRemainingArguments = $true)]
  [string[]]$RemainingArgs
)

$target = Join-Path $PSScriptRoot 'be/create_app_server.ps1'
& $target @RemainingArgs
exit $LASTEXITCODE
