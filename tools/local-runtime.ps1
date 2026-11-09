# Read-only shared runtime profile loader, compatible with Windows PowerShell 5.1.
function Get-AutoPhysicistRuntimeProfile {
  $profilePath = Join-Path $PSScriptRoot '../shared/local-runtime.json'
  $profile = Get-Content -LiteralPath $profilePath -Raw | ConvertFrom-Json
  if ($profile.profileId -cne 'autophysicist-v4' -or $profile.browserStorageNamespace -cne 'autophysicist:v4') {
    throw 'Invalid v4 local runtime profile or browser storage namespace.'
  }
  $ports = @($profile.frontendPort, $profile.backendPort, $profile.relayPort)
  foreach ($port in $ports) {
    if ($null -eq $port -or $port -is [string] -or $port -lt 1 -or $port -gt 65535 -or [Math]::Floor($port) -ne $port) {
      throw 'Local runtime ports must be distinct integers between 1 and 65535.'
    }
  }
  if (@($ports | Select-Object -Unique).Count -ne 3) {
    throw 'Local runtime ports must be distinct integers between 1 and 65535.'
  }
  return $profile
}
