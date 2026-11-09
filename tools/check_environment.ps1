[CmdletBinding()]
param([switch]$RunProjectChecks, [switch]$RequirePdf)

$ErrorActionPreference = 'Stop'
$ProjectRoot = Split-Path -Parent $PSScriptRoot
. (Join-Path $PSScriptRoot 'local-runtime.ps1')
$requirePdfCheck = [bool]$RequirePdf
. (Join-Path $PSScriptRoot 'check_pdf_environment.ps1') -FunctionsOnly
$localRuntimeProfile = Get-AutoPhysicistRuntimeProfile
$script:Failures = 0
$script:Warnings = 0

function Write-Result {
  param([ValidateSet('PASS', 'WARN', 'FAIL', 'INFO')][string]$Status, [string]$Message)
  Write-Host ("[{0}] {1}" -f $Status, $Message)
  if ($Status -eq 'FAIL') { $script:Failures += 1 }
  if ($Status -eq 'WARN') { $script:Warnings += 1 }
}
function Resolve-CommandPath {
  param([string]$Name)
  $command = Get-Command $Name -ErrorAction SilentlyContinue
  if ($command) { return $command.Source }
  return $null
}
function Test-Port {
  param([int]$Port, [string]$Label)
  try {
    $listener = Get-NetTCPConnection -LocalPort $Port -State Listen -ErrorAction SilentlyContinue
    if ($listener) { Write-Result 'WARN' "$Label port $Port is in use; check launcher ownership before starting another service." }
    else { Write-Result 'PASS' "$Label port $Port is available." }
  } catch { Write-Result 'INFO' "Could not inspect $Label port $Port." }
}
Write-Host 'AutoPhysicist environment check: passive by default, no installation or write probe.'
$node = Resolve-CommandPath 'node'
if (-not $node) { Write-Result 'FAIL' 'Node.js 20.19 or newer is required.' }
else {
  $version = (& $node --version | Out-String).Trim()
  if ($LASTEXITCODE -ne 0 -or [version]($version.TrimStart('v')) -lt [version]'20.19.0') { Write-Result 'FAIL' 'Node.js 20.19 or newer is required.' }
  else { Write-Result 'PASS' "Node.js $version" }
}
$npm = Resolve-CommandPath 'npm'
if (-not $npm) { Write-Result 'FAIL' 'npm was not found.' }
else { Write-Result 'PASS' 'npm is available.' }
foreach ($directory in @('node_modules', 'server/node_modules')) {
  if (Test-Path -LiteralPath (Join-Path $ProjectRoot $directory)) { Write-Result 'PASS' "$directory is present; locked consistency is checked by npm run verify." }
  else { Write-Result 'WARN' "$directory is missing. Install the corresponding Node lockfile explicitly with npm ci." }
}
$python = Join-Path $ProjectRoot '.venv/Scripts/python.exe'
if (-not (Test-Path -LiteralPath $python)) { $python = Join-Path $ProjectRoot '.venv/bin/python' }
if (-not (Test-Path -LiteralPath $python)) { $python = Resolve-CommandPath 'python' }
if (-not $python) { $python = Resolve-CommandPath 'python3' }
if (-not $python) { Write-Result 'FAIL' 'Python is unavailable. Full baseline support is defined in environment-contract.json; no system installation was attempted.' }
else {
  try {
    $previous = $ErrorActionPreference
    $ErrorActionPreference = 'Continue'
    $output = & $python -I -B (Join-Path $PSScriptRoot 'bootstrap_python_environment.py') --check --json 2>&1
    $code = $LASTEXITCODE
    $ErrorActionPreference = $previous
    $pythonState = ($output | Out-String) | ConvertFrom-Json
    if ($code -ne 0 -or -not $pythonState.ready) { Write-Result 'FAIL' ('Exact Python baseline mismatch: ' + ($pythonState.issues -join '; ')) }
    else { Write-Result 'PASS' "Exact Python baseline $($pythonState.contractId) matches all $($pythonState.lockedDistributionCount) locked distributions." }
    Write-Result 'INFO' 'API-authored program dependencies require a separately reviewed environment; baseline validation is not execution approval.'
  } catch { Write-Result 'FAIL' ("Python inspection failed: " + $_.Exception.Message) }
  finally { $ErrorActionPreference = 'Stop' }
}
try {
  $pdf = Get-AutoPhysicistPdfEnvironment $ProjectRoot
  if ($pdf.Ready) { Write-Result 'PASS' "PDF renderer prerequisites: $($pdf.EngineVersion)" }
  else {
    $severity = if ($requirePdfCheck) { 'FAIL' } else { 'WARN' }
    Write-Result $severity ('PDF renderer prerequisites: ' + ($pdf.Issues -join '; '))
  }
  Write-Result 'INFO' 'PDF tool/package presence is not a compile test, glyph-coverage proof or visual inspection. No TeX installer was run.'
} catch { Write-Result 'FAIL' $_.Exception.Message }

Test-Port $localRuntimeProfile.frontendPort 'Frontend'
Test-Port $localRuntimeProfile.backendPort 'Backend'
Test-Port $localRuntimeProfile.relayPort 'Codex Live'
if (Test-Path -LiteralPath (Join-Path $ProjectRoot 'data/models.json')) {
  Write-Result 'INFO' 'A local model registry exists; no key or model-registry content was read.'
} else { Write-Result 'INFO' 'Configure local API credentials after startup; credentials are not included in a source release.' }
Write-Result 'INFO' 'No project write probe, Python/TeX installation, research task, or generated program was executed.'
if ($RunProjectChecks -and $script:Failures -eq 0) {
  Write-Host 'Explicit RunProjectChecks: verification may generate build outputs and execute fixed trusted test fixtures.'
  Push-Location $ProjectRoot
  try {
    & npm run verify
    if ($LASTEXITCODE -ne 0) { Write-Result 'FAIL' 'npm run verify failed.' }
    else { Write-Result 'PASS' 'npm run verify passed.' }
  } finally { Pop-Location }
}
Write-Host ("Summary: {0} failure(s), {1} warning(s)." -f $script:Failures, $script:Warnings)
if ($script:Failures -gt 0) { exit 1 }
exit 0
