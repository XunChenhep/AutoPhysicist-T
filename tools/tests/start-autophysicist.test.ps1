# Offline Windows PowerShell 5.1 tests. All service/process/network boundaries
# are mocked; no real AutoPhysicist service is started or stopped.
$ErrorActionPreference = 'Stop'
$projectRoot = [IO.Path]::GetFullPath((Join-Path $PSScriptRoot '../..'))
$launcherPath = Join-Path $projectRoot 'tools/start-autophysicist.ps1'
$nodePathForTests = (Get-Command node.exe -ErrorAction Stop).Source
. $launcherPath

$script:TestCount = 0
$script:StartupLog = $null
$script:FixtureReleaseContract = [pscustomobject]@{
  schemaVersion = 'autophysicist-release-contract-v1'; application = 'autophysicist'; packageVersion = '0.1.0'
  fingerprint = ('a' * 64); sourceFingerprint = ('b' * 64); workflowFingerprint = ('c' * 64); capacityFingerprint = ('d' * 64); sourceFileCount = 10
  modelCapacity = [pscustomobject]@{ id = 'autophysicist-deepseek-v4-fixed-v1'; contextTokens = 1000000; maxOutputTokens = 384000; safetyTokens = 32000; responseBytes = 8388608; httpJsonBytes = 67108864 }
}
$realGetServiceState = (Get-Item Function:\Get-ServiceState).ScriptBlock
$realGetRunningBackendReleaseContract = (Get-Item Function:\Get-RunningBackendReleaseContract).ScriptBlock
$realStartLocalService = (Get-Item Function:\Start-LocalService).ScriptBlock
$realTestProxyReady = (Get-Item Function:\Test-ProxyReady).ScriptBlock
$testName = 'autophysicist-startup-' + [Guid]::NewGuid().ToString('N')
$temporaryRoot = Join-Path ([IO.Path]::GetTempPath()) $testName
# Construct Unicode without depending on Windows PowerShell's no-BOM encoding.
$fixtureRoot = Join-Path $temporaryRoot ('project ' + [char]0x8BFE + [char]0x9898 + ' with spaces')
$null = New-Item -ItemType Directory -Path $fixtureRoot -Force
$null = New-Item -ItemType Directory -Path (Join-Path $fixtureRoot 'server/dist') -Force
$null = New-Item -ItemType File -Path (Join-Path $fixtureRoot 'server/dist/index.js')
$null = New-Item -ItemType Directory -Path (Join-Path $fixtureRoot 'tools') -Force
$null = New-Item -ItemType File -Path (Join-Path $fixtureRoot 'tools/stable-frontend.mjs')
$null = New-Item -ItemType Directory -Path (Join-Path $fixtureRoot 'dist') -Force
$null = New-Item -ItemType File -Path (Join-Path $fixtureRoot 'dist/index.html')

function Assert-Equal($Actual, $Expected, [string]$Label) {
  if ($Actual -ne $Expected) { throw ('{0}: expected [{1}], got [{2}]' -f $Label, $Expected, $Actual) }
}

function Test-Case([string]$Name, [scriptblock]$Action) {
  & $Action
  $script:TestCount += 1
  Write-Host ('PASS ' + $Name)
}

function Get-NetTCPConnection { param($State, $LocalPort, $ErrorAction) return $script:MockListeners }
function Get-CimInstance { param($ClassName, $Filter) return $script:MockProcesses }
function Get-LocalJson {
  param($Client, [string]$Url)
  if ($script:MockResponses.ContainsKey($Url)) { return $script:MockResponses[$Url] }
  return [pscustomobject]@{ Status = 0; Value = $null }
}
function Set-Probe([string]$Url, [int]$Status, $Value) {
  $script:MockResponses[$Url] = [pscustomobject]@{ Status = $Status; Value = $Value }
}
function Reset-Probes {
  $script:ExpectedReleaseContract = $null
  $script:MockListeners = @()
  $script:MockProcesses = @()
  $script:MockResponses = @{}
}
function New-Owner([string]$Role, [string]$Root) {
  $entry = switch ($Role) {
    'frontend' { 'node_modules/vite/bin/vite.js' }
    'backend' { 'server/node_modules/tsx/dist/cli.mjs' }
    'relay' { 'tools/live-api-relay.mjs' }
  }
  $arguments = if ($Role -eq 'backend') { ' watch src/index.ts' } else { '' }
  return [pscustomobject]@{ Name = 'node.exe'; ProcessId = 42; CommandLine = ('node "' + (Join-Path $Root $entry) + '"' + $arguments) }
}
function Set-Listener($Owner) {
  $script:MockListeners = @([pscustomobject]@{ OwningProcess = $Owner.ProcessId })
  $script:MockProcesses = @($Owner)
}
function Identity([string]$Role, [string]$Root, [bool]$Ready = $true) {
  return [pscustomobject]@{ ok = $Ready; service = 'autophysicist'; role = $Role; projectRoot = $Root }
}

$backend = [pscustomobject]@{ Role = 'backend'; Port = 8788; HealthPath = '/api/health' }
$frontend = [pscustomobject]@{ Role = 'frontend'; Port = 5174; HealthPath = '/__autophysicist' }
$relay = [pscustomobject]@{ Role = 'relay'; Port = 9803; HealthPath = '/__status' }

try {
  Test-Case 'The shared v4 profile isolates all three default ports' {
    $profile = Get-AutoPhysicistRuntimeProfile
    Assert-Equal $profile.frontendPort 5174 'v4 frontend'
    Assert-Equal $profile.backendPort 8788 'v4 backend'
    Assert-Equal $profile.relayPort 9803 'v4 relay'
    Assert-Equal $profile.browserStorageNamespace 'autophysicist:v4' 'isolated browser keys'
  }
  Test-Case 'Unicode and spaces survive canonical project identity' {
    Assert-Equal (Test-SameProject $fixtureRoot ($fixtureRoot.Replace('\', '/') + '/')) $true 'same project'
    Assert-Equal (Test-SameProject $fixtureRoot ($fixtureRoot + '-other')) $false 'prefix sibling'
  }
  Test-Case 'A missing listener with no matching process is missing' {
    Reset-Probes
    Assert-Equal (& $realGetServiceState $null $backend $fixtureRoot).State 'missing' 'state'
  }
  Test-Case 'An owned process without its listener is starting, not missing' {
    Reset-Probes
    $script:MockProcesses = @(New-Owner 'backend' $fixtureRoot)
    Assert-Equal (& $realGetServiceState $null $backend $fixtureRoot).State 'starting' 'state'
  }
  Test-Case 'A different project process does not suppress missing service startup' {
    Reset-Probes
    $script:MockProcesses = @(New-Owner 'backend' ($fixtureRoot + '-other'))
    Assert-Equal (& $realGetServiceState $null $backend $fixtureRoot).State 'missing' 'state'
  }
  Test-Case 'A healthy identity from another project is a conflict' {
    Reset-Probes
    Set-Listener (New-Owner 'backend' $fixtureRoot)
    Set-Probe 'http://127.0.0.1:8788/api/health' 200 (Identity 'backend' ($fixtureRoot + '-other'))
    Assert-Equal (& $realGetServiceState $null $backend $fixtureRoot).State 'conflict' 'state'
  }
  Test-Case 'An owned healthy backend is ready' {
    Reset-Probes
    Set-Listener (New-Owner 'backend' $fixtureRoot)
    Set-Probe 'http://127.0.0.1:8788/api/health' 200 (Identity 'backend' $fixtureRoot)
    Assert-Equal (& $realGetServiceState $null $backend $fixtureRoot).State 'ready' 'state'
  }
  Test-Case 'An existing watch backend is identified without being replaced' {
    Reset-Probes
    Set-Listener (New-Owner 'backend' $fixtureRoot)
    Set-Probe 'http://127.0.0.1:8788/api/health' 200 (Identity 'backend' $fixtureRoot)
    $state = & $realGetServiceState $null $backend $fixtureRoot
    Assert-Equal $state.RuntimeMode 'watch' 'runtime mode'
    if (-not $state.Detail.Contains('Existing process preserved')) { throw 'The watch warning must preserve the active service.' }
  }
  Test-Case 'A stable compiled backend is recognized by its exact project entry point' {
    Reset-Probes
    $owner = [pscustomobject]@{ Name = 'node.exe'; ProcessId = 42; CommandLine = ('node "' + (Join-Path $fixtureRoot 'server/dist/index.js') + '"') }
    Set-Listener $owner
    Set-Probe 'http://127.0.0.1:8788/api/health' 200 (Identity 'backend' $fixtureRoot)
    Assert-Equal (& $realGetServiceState $null $backend $fixtureRoot).RuntimeMode 'stable' 'runtime mode'
    Assert-Equal (Test-ServiceProcess $owner 'backend' ($fixtureRoot + '-other')) $false 'foreign project'
    $owner.CommandLine = 'node "' + (Join-Path $fixtureRoot 'server/dist/index.js.bak') + '"'
    Assert-Equal (Test-ServiceProcess $owner 'backend' $fixtureRoot) $false 'entry point suffix'
  }
  Test-Case 'A compiled backend starting without a listener is not duplicated' {
    Reset-Probes
    $script:MockProcesses = @([pscustomobject]@{ Name = 'node.exe'; ProcessId = 42; CommandLine = ('node "' + (Join-Path $fixtureRoot 'server/dist/index.js') + '"') })
    Assert-Equal (& $realGetServiceState $null $backend $fixtureRoot).State 'starting' 'state'
  }
  Test-Case 'A stable frontend is recognized only by its exact project entry point' {
    Reset-Probes
    $owner = [pscustomobject]@{ Name = 'node.exe'; ProcessId = 42; CommandLine = ('node "' + (Join-Path $fixtureRoot 'tools/stable-frontend.mjs') + '" --root "' + $fixtureRoot + '"') }
    Assert-Equal (Test-ServiceProcess $owner 'frontend' $fixtureRoot) $true 'stable frontend owner'
    Assert-Equal (Test-ServiceProcess $owner 'frontend' ($fixtureRoot + '-other')) $false 'foreign project'
    Set-Listener $owner
    Set-Probe 'http://127.0.0.1:5174/__autophysicist' 200 (Identity 'frontend' $fixtureRoot)
    Assert-Equal (& $realGetServiceState $null $frontend $fixtureRoot).State 'ready' 'owned frontend ready'
    $owner.CommandLine = 'node "' + (Join-Path $fixtureRoot 'tools/stable-frontend.mjs.bak') + '" --root "' + $fixtureRoot + '"'
    Assert-Equal (Test-ServiceProcess $owner 'frontend' $fixtureRoot) $false 'entry point suffix'
  }
  Test-Case 'A stable frontend starting without a listener is not duplicated' {
    Reset-Probes
    $script:MockProcesses = @([pscustomobject]@{ Name = 'node.exe'; ProcessId = 42; CommandLine = ('node "' + (Join-Path $fixtureRoot 'tools/stable-frontend.mjs') + '"') })
    Assert-Equal (& $realGetServiceState $null $frontend $fixtureRoot).State 'starting' 'state'
    $script:MockProcesses[0].CommandLine = 'node "' + (Join-Path $fixtureRoot 'tools/stable-frontend.mjs.bak') + '"'
    Assert-Equal (& $realGetServiceState $null $frontend $fixtureRoot).State 'missing' 'suffix owner does not suppress startup'
  }
  Test-Case 'Only a verified ready stable backend supplies the running release' {
    Reset-Probes
    Set-Listener ([pscustomobject]@{ Name = 'node.exe'; ProcessId = 42; CommandLine = ('node "' + (Join-Path $fixtureRoot 'server/dist/index.js') + '"') })
    $identity = Identity 'backend' $fixtureRoot
    $identity | Add-Member -NotePropertyName releaseContract -NotePropertyValue $script:FixtureReleaseContract
    Set-Probe 'http://127.0.0.1:8788/api/health' 200 $identity
    $runningRelease = & $realGetRunningBackendReleaseContract $null $fixtureRoot
    Assert-Equal (Test-ReleaseIdentity $runningRelease $script:FixtureReleaseContract) $true 'verified running release'
    $originalProfile = $script:LocalRuntimeProfile
    try {
      $script:LocalRuntimeProfile = [pscustomobject]@{ frontendPort = 65101; backendPort = 65102; relayPort = 65103 }
      $script:MockResponses = @{}
      Set-Probe 'http://127.0.0.1:65102/api/health' 200 $identity
      Assert-Equal (Test-ReleaseIdentity (& $realGetRunningBackendReleaseContract $null $fixtureRoot) $script:FixtureReleaseContract) $true 'shared backend profile port'
    } finally { $script:LocalRuntimeProfile = $originalProfile }
  }
  Test-Case 'A backend cannot pin a release without exact stable process ownership' {
    Reset-Probes
    $identity = Identity 'backend' $fixtureRoot
    $identity | Add-Member -NotePropertyName releaseContract -NotePropertyValue $script:FixtureReleaseContract
    Set-Probe 'http://127.0.0.1:8788/api/health' 200 $identity
    Assert-Equal (& $realGetRunningBackendReleaseContract $null $fixtureRoot) $null 'no listener'
    foreach ($owner in @(
      (New-Owner 'backend' $fixtureRoot),
      [pscustomobject]@{ Name = 'node.exe'; ProcessId = 42; CommandLine = ('node "' + (Join-Path ($fixtureRoot + '-other') 'server/dist/index.js') + '"') },
      [pscustomobject]@{ Name = 'node.exe'; ProcessId = 42; CommandLine = ('node "' + (Join-Path $fixtureRoot 'server/dist/index.js.bak') + '"') }
    )) {
      Set-Listener $owner
      Assert-Equal (& $realGetRunningBackendReleaseContract $null $fixtureRoot) $null 'watch, foreign, or suffix owner refused'
    }
    $script:MockProcesses = @()
    Assert-Equal (& $realGetRunningBackendReleaseContract $null $fixtureRoot) $null 'unidentified listener owner'
  }
  Test-Case 'Unready, foreign, and legacy backend identities cannot pin a release' {
    Reset-Probes
    Set-Listener ([pscustomobject]@{ Name = 'node.exe'; ProcessId = 42; CommandLine = ('node "' + (Join-Path $fixtureRoot 'server/dist/index.js') + '"') })
    foreach ($scenario in @('unavailable', 'not ready', 'foreign project', 'wrong role', 'wrong service', 'incompatible', 'legacy')) {
      $identity = Identity 'backend' $fixtureRoot
      $identity | Add-Member -NotePropertyName releaseContract -NotePropertyValue $script:FixtureReleaseContract
      $status = 200
      switch ($scenario) {
        'unavailable' { $status = 503 }
        'not ready' { $identity.ok = $false }
        'foreign project' { $identity.projectRoot = $fixtureRoot + '-other' }
        'wrong role' { $identity.role = 'frontend' }
        'wrong service' { $identity.service = 'another-service' }
        'incompatible' { $identity | Add-Member -NotePropertyName status -NotePropertyValue 'incompatible' }
        'legacy' { $identity = [pscustomobject]@{ ok = $true; releaseContract = $script:FixtureReleaseContract } }
      }
      Set-Probe 'http://127.0.0.1:8788/api/health' $status $identity
      Assert-Equal (& $realGetRunningBackendReleaseContract $null $fixtureRoot) $null $scenario
    }
  }
  Test-Case 'An incomplete or malformed backend release cannot become the pinned contract' {
    Reset-Probes
    Set-Listener ([pscustomobject]@{ Name = 'node.exe'; ProcessId = 42; CommandLine = ('node "' + (Join-Path $fixtureRoot 'server/dist/index.js') + '"') })
    foreach ($scenario in @('missing', 'wrong schema', 'wrong application', 'missing version', 'invalid fingerprint', 'missing capacity', 'missing capacity id', 'zero capacity', 'fractional capacity', 'text capacity', 'boolean capacity', 'overflowing token budget', 'zero source count', 'fractional source count', 'text source count')) {
      $identity = Identity 'backend' $fixtureRoot
      $contract = $script:FixtureReleaseContract | ConvertTo-Json -Depth 5 | ConvertFrom-Json
      switch ($scenario) {
        'missing' { $contract = $null }
        'wrong schema' { $contract.schemaVersion = 'another-schema' }
        'wrong application' { $contract.application = 'another-application' }
        'missing version' { $contract.packageVersion = $null }
        'invalid fingerprint' { $contract.sourceFingerprint = 'invalid' }
        'missing capacity' { $contract.modelCapacity = $null }
        'missing capacity id' { $contract.modelCapacity.id = $null }
        'zero capacity' { $contract.modelCapacity.responseBytes = 0 }
        'fractional capacity' { $contract.modelCapacity.responseBytes = 1.5 }
        'text capacity' { $contract.modelCapacity.responseBytes = '8388608' }
        'boolean capacity' { $contract.modelCapacity.responseBytes = $true }
        'overflowing token budget' { $contract.modelCapacity.contextTokens = $contract.modelCapacity.maxOutputTokens }
        'zero source count' { $contract.sourceFileCount = 0 }
        'fractional source count' { $contract.sourceFileCount = 1.5 }
        'text source count' { $contract.sourceFileCount = '10' }
      }
      $identity | Add-Member -NotePropertyName releaseContract -NotePropertyValue $contract
      Set-Probe 'http://127.0.0.1:8788/api/health' 200 $identity
      try { $runningRelease = & $realGetRunningBackendReleaseContract $null $fixtureRoot }
      catch { throw ('Malformed contract must be rejected safely (' + $scenario + '): ' + $_.Exception.Message) }
      Assert-Equal $runningRelease $null $scenario
    }
  }
  Test-Case 'An owned backend with HTTP 503 is still starting' {
    Reset-Probes
    Set-Listener (New-Owner 'backend' $fixtureRoot)
    Set-Probe 'http://127.0.0.1:8788/api/health' 503 (Identity 'backend' $fixtureRoot $false)
    Assert-Equal (& $realGetServiceState $null $backend $fixtureRoot).State 'starting' 'state'
  }
  Test-Case 'A legacy backend is accepted only with matching process ownership' {
    Reset-Probes
    Set-Listener (New-Owner 'backend' $fixtureRoot)
    Set-Probe 'http://127.0.0.1:8788/api/health' 200 ([pscustomobject]@{ ok = $true })
    Assert-Equal (& $realGetServiceState $null $backend $fixtureRoot).State 'ready' 'legacy state'
    Set-Listener (New-Owner 'backend' ($fixtureRoot + '-other'))
    Assert-Equal (& $realGetServiceState $null $backend $fixtureRoot).State 'conflict' 'foreign legacy state'
  }
  Test-Case 'A legacy frontend requires both ownership and an HTTP 200 page' {
    Reset-Probes
    Set-Listener (New-Owner 'frontend' $fixtureRoot)
    Set-Probe 'http://127.0.0.1:5174/__autophysicist' 404 $null
    Assert-Equal (& $realGetServiceState $null $frontend $fixtureRoot).State 'starting' 'missing page'
    Set-Probe 'http://127.0.0.1:5174/' 200 $null
    Assert-Equal (& $realGetServiceState $null $frontend $fixtureRoot).State 'ready' 'legacy page'
    Set-Listener (New-Owner 'frontend' ($fixtureRoot + '-other'))
    Assert-Equal (& $realGetServiceState $null $frontend $fixtureRoot).State 'conflict' 'foreign page'
  }
  Test-Case 'A relay from another runtime directory or model is a conflict' {
    Reset-Probes
    Set-Listener (New-Owner 'relay' $fixtureRoot)
    Set-Probe 'http://127.0.0.1:9803/__status' 200 ([pscustomobject]@{
      model = 'codex-live'; mode = 'human_in_the_loop'; runtimeRoot = (Join-Path ($fixtureRoot + '-other') 'app-data/live-api/codex')
    })
    Assert-Equal (& $realGetServiceState $null $relay $fixtureRoot).State 'conflict' 'foreign runtime'
    Set-Probe 'http://127.0.0.1:9803/__status' 200 ([pscustomobject]@{
      model = 'another-model'; mode = 'human_in_the_loop'; runtimeRoot = (Join-Path $fixtureRoot 'app-data/live-api/codex')
    })
    Assert-Equal (& $realGetServiceState $null $relay $fixtureRoot).State 'conflict' 'foreign model'
    Set-Probe 'http://127.0.0.1:9803/__status' 200 ([pscustomobject]@{
      model = 'codex-live'; mode = 'human_in_the_loop'; runtimeRoot = (Join-Path $fixtureRoot 'app-data/live-api/codex')
      pending = @(); orphaned = @('req-100.json')
    })
    Assert-Equal (& $realGetServiceState $null $relay $fixtureRoot).State 'ready' 'retained orphan is not a failed service'
    Set-Probe 'http://127.0.0.1:9803/__status' 200 ([pscustomobject]@{
      model = 'codex-live'; mode = 'human_in_the_loop'; runtimeRoot = (Join-Path $fixtureRoot 'app-data/live-api/codex')
      pending = @('req-101.json'); orphaned = @('req-100.json')
    })
    Assert-Equal (& $realGetServiceState $null $relay $fixtureRoot).State 'ready' 'an active relay is reused, not restarted'
  }
  Test-Case 'Frontend proxy readiness validates backend identity' {
    Reset-Probes
    Set-Probe 'http://127.0.0.1:5174/api/health' 200 (Identity 'backend' ($fixtureRoot + '-other'))
    Assert-Equal (& $realTestProxyReady $null $fixtureRoot) $false 'foreign backend'
    Set-Probe 'http://127.0.0.1:5174/api/health' 502 $null
    Assert-Equal (& $realTestProxyReady $null $fixtureRoot) $false 'proxy failure'
    Set-Probe 'http://127.0.0.1:5174/api/health' 200 (Identity 'backend' $fixtureRoot)
    Assert-Equal (& $realTestProxyReady $null $fixtureRoot) $true 'correct backend'
  }
  Test-Case 'An owned backend with a different release is stale, not reusable' {
    Reset-Probes
    $script:ExpectedReleaseContract = $script:FixtureReleaseContract
    Set-Listener (New-Owner 'backend' $fixtureRoot)
    $identity = Identity 'backend' $fixtureRoot
    $actual = $script:FixtureReleaseContract | ConvertTo-Json -Depth 5 | ConvertFrom-Json
    $actual.sourceFingerprint = 'e' * 64
    $identity | Add-Member -NotePropertyName releaseContract -NotePropertyValue $actual
    Set-Probe 'http://127.0.0.1:8788/api/health' 200 $identity
    $state = & $realGetServiceState $null $backend $fixtureRoot
    Assert-Equal $state.State 'stale' 'state'
    if (-not $state.Detail.Contains('Existing processes were preserved')) { throw 'Stale release must preserve the service.' }
  }
  Test-Case 'A legacy identity cannot bypass an active release check' {
    Reset-Probes
    $script:ExpectedReleaseContract = $script:FixtureReleaseContract
    Set-Listener (New-Owner 'backend' $fixtureRoot)
    Set-Probe 'http://127.0.0.1:8788/api/health' 200 ([pscustomobject]@{ ok = $true })
    Assert-Equal (& $realGetServiceState $null $backend $fixtureRoot).State 'stale' 'legacy backend refused'
  }
  Test-Case 'A matching fingerprint cannot hide a changed token capacity' {
    Reset-Probes
    $script:ExpectedReleaseContract = $script:FixtureReleaseContract
    Set-Listener (New-Owner 'backend' $fixtureRoot)
    $identity = Identity 'backend' $fixtureRoot
    $actual = $script:FixtureReleaseContract | ConvertTo-Json -Depth 5 | ConvertFrom-Json
    $actual.modelCapacity.contextTokens = 64000
    $identity | Add-Member -NotePropertyName releaseContract -NotePropertyValue $actual
    Set-Probe 'http://127.0.0.1:8788/api/health' 200 $identity
    Assert-Equal (& $realGetServiceState $null $backend $fixtureRoot).State 'stale' 'capacity mismatch'
  }
  Test-Case 'The frontend source-staleness refusal is not reported as ready' {
    Reset-Probes
    $script:ExpectedReleaseContract = $script:FixtureReleaseContract
    Set-Listener (New-Owner 'frontend' $fixtureRoot)
    $identity = Identity 'frontend' $fixtureRoot $false
    $identity | Add-Member -NotePropertyName releaseContract -NotePropertyValue $script:FixtureReleaseContract
    $identity | Add-Member -NotePropertyName status -NotePropertyValue 'incompatible'
    Set-Probe 'http://127.0.0.1:5174/__autophysicist' 503 $identity
    Assert-Equal (& $realGetServiceState $null $frontend $fixtureRoot).State 'stale' 'frontend drift'
  }
  Test-Case 'Proxy readiness also requires the same release contract' {
    Reset-Probes
    $script:ExpectedReleaseContract = $script:FixtureReleaseContract
    $identity = Identity 'backend' $fixtureRoot
    Set-Probe 'http://127.0.0.1:5174/api/health' 200 $identity
    Assert-Equal (& $realTestProxyReady $null $fixtureRoot) $false 'missing contract'
    $identity | Add-Member -NotePropertyName releaseContract -NotePropertyValue $script:FixtureReleaseContract
    Assert-Equal (& $realTestProxyReady $null $fixtureRoot) $true 'matching contract'
    $script:ExpectedReleaseContract = $null
  }

  # Capture actual spawn arguments without launching any process.
  function Start-Process {
    param($FilePath, $ArgumentList, $WorkingDirectory, $WindowStyle, [switch]$PassThru, $RedirectStandardOutput, $RedirectStandardError)
    $script:LastSpawn = $PSBoundParameters
    return [pscustomobject]@{ Id = 4242 }
  }
  Test-Case 'Service spawn quotes Unicode paths and uses hidden windows' {
    $script:ExpectedReleaseContract = $script:FixtureReleaseContract
    foreach ($service in @($backend, $frontend, $relay)) {
      $null = & $realStartLocalService $service $fixtureRoot $nodePathForTests $temporaryRoot
      Assert-Equal $script:LastSpawn.WindowStyle 'Hidden' 'window visibility'
      Assert-Equal $script:LastSpawn.FilePath $nodePathForTests 'executable'
      if (-not $script:LastSpawn.ArgumentList.StartsWith('"' + $fixtureRoot)) { throw 'Entry point path must be double quoted.' }
      if ($service.Role -eq 'relay' -and -not $script:LastSpawn.ArgumentList.Contains('"--runtime=' + (Join-Path $fixtureRoot 'app-data/live-api/codex') + '"')) {
        throw 'Relay runtime path with spaces must remain a single quoted argument.'
      }
      if ($service.Role -eq 'backend') {
        Assert-Equal $script:LastSpawn.ArgumentList ('"' + (Join-Path $fixtureRoot 'server/dist/index.js') + '"') 'stable default entry'
        Assert-Equal $script:LastSpawn.WorkingDirectory (Join-Path $fixtureRoot 'server') 'backend working directory'
      }
      if ($service.Role -eq 'frontend') {
        $expectedArguments = @((Join-Path $fixtureRoot 'tools/stable-frontend.mjs'), '--root', $fixtureRoot, '--port', '5174', '--backend-port', '8788', '--expected-release', $script:FixtureReleaseContract.fingerprint)
        Assert-Equal $script:LastSpawn.ArgumentList (($expectedArguments | ForEach-Object { '"' + $_ + '"' }) -join ' ') 'stable frontend default and release binding'
        Assert-Equal $script:LastSpawn.WorkingDirectory $fixtureRoot 'frontend working directory'
      }
    }
  }
  Test-Case 'The Vite frontend requires explicit dev mode' {
    $null = & $realStartLocalService $frontend $fixtureRoot $nodePathForTests $temporaryRoot 'stable' 'dev'
    $expectedArguments = @((Join-Path $fixtureRoot 'node_modules/vite/bin/vite.js'), '--host', '127.0.0.1', '--port', '5174', '--strictPort')
    Assert-Equal $script:LastSpawn.ArgumentList (($expectedArguments | ForEach-Object { '"' + $_ + '"' }) -join ' ') 'explicit development frontend'
    Assert-Equal $script:LastSpawn.WindowStyle 'Hidden' 'development window visibility'
  }
  Test-Case 'Watch mode is explicit and never chosen as a stable build fallback' {
    $null = & $realStartLocalService $backend $fixtureRoot $nodePathForTests $temporaryRoot 'watch'
    if (-not $script:LastSpawn.ArgumentList.Contains('"watch" "src/index.ts"')) { throw 'Explicit watch mode did not select tsx watch.' }
    $emptyRoot = Join-Path $temporaryRoot 'missing-build'
    $null = New-Item -ItemType Directory -Path $emptyRoot -Force
    $script:LastSpawn = $null
    $rejected = $false
    try { $null = & $realStartLocalService $backend $emptyRoot $nodePathForTests $temporaryRoot } catch { $rejected = $_.Exception.Message.Contains('compiled backend entry is missing') }
    Assert-Equal $rejected $true 'missing build rejected'
    Assert-Equal $script:LastSpawn $null 'no stale or watch fallback spawn'
  }
  Test-Case 'Spawned ports follow the shared profile rather than old literals' {
    $originalProfile = $script:LocalRuntimeProfile
    try {
      $script:LocalRuntimeProfile = [pscustomobject]@{ frontendPort = 65101; backendPort = 65102; relayPort = 65103 }
      $null = & $realStartLocalService $frontend $fixtureRoot $nodePathForTests $temporaryRoot
      if (-not $script:LastSpawn.ArgumentList.Contains('"--port" "65101"')) { throw 'Frontend ignored the profile.' }
      if (-not $script:LastSpawn.ArgumentList.Contains('"--backend-port" "65102"')) { throw 'Stable frontend backend proxy ignored the profile.' }
      $null = & $realStartLocalService $frontend $fixtureRoot $nodePathForTests $temporaryRoot 'stable' 'dev'
      if (-not $script:LastSpawn.ArgumentList.Contains('"--port" "65101"')) { throw 'Development frontend ignored the profile.' }
      $null = & $realStartLocalService $relay $fixtureRoot $nodePathForTests $temporaryRoot
      if (-not $script:LastSpawn.ArgumentList.Contains('"--port=65103"')) { throw 'Relay ignored the profile.' }
    } finally { $script:LocalRuntimeProfile = $originalProfile }
  }

  # Entire launcher tests: no real network, process spawning, dependency setup,
  # Python probing or model calls. The only native command is node --version.
  function New-LocalHttpClient {
    $client = [pscustomobject]@{}
    $client | Add-Member -MemberType ScriptMethod -Name Dispose -Value { }
    return $client
  }
  function Get-ExpectedReleaseContract {
    param([string]$ProjectRoot)
    $script:SourceReleaseReads += 1
    if ($script:SourceReleaseReads -gt 1 -and $script:AfterSetupReleaseContract) { return $script:AfterSetupReleaseContract }
    return $script:FixtureReleaseContract
  }
  function Get-RunningBackendReleaseContract {
    param($Client, [string]$ProjectRoot)
    return $script:RunningBackendReleaseContract
  }
  function Test-FrontendSnapshot {
    param([string]$ProjectRoot, [string]$Fingerprint)
    $script:FrontendSnapshotChecks.Add([pscustomobject]@{ ProjectRoot = $ProjectRoot; Fingerprint = $Fingerprint })
    return $script:FrontendSnapshotReady
  }
  function Get-ServiceState {
    param($Client, $Service, [string]$ProjectRoot)
    return [pscustomobject]@{ State = $script:States[$Service.Role]; Detail = 'Offline test fixture.' }
  }
  function Test-ProxyReady { param($Client, [string]$ProjectRoot) return $script:ProxyReady }
  function Start-LocalService {
    param($Service, [string]$ProjectRoot, [string]$NodePath, [string]$LogDirectory, [string]$SelectedBackendMode, [string]$SelectedFrontendMode)
    $script:SpawnRoles.Add($Service.Role)
    if ($Service.Role -eq 'backend') { $script:SpawnBackendMode = $SelectedBackendMode }
    if ($Service.Role -eq 'frontend') { $script:SpawnFrontendMode = $SelectedFrontendMode }
    $script:States[$Service.Role] = 'ready'
    return [pscustomobject]@{ Id = 4242 }
  }
  function Invoke-SetupStep {
    param([string]$Executable, [string[]]$Arguments, [string]$Label)
    $script:SetupLabels.Add($Label)
    $script:SetupSteps.Add([pscustomobject]@{ Executable = $Executable; Arguments = $Arguments; Label = $Label })
    if ($script:FailBackendBuild -and $Label -eq 'Building the stable backend snapshot...') { throw 'Test backend build failure.' }
    if ($script:FailFrontendBuild -and $Label -eq 'Building the stable frontend snapshot...') { throw 'Test frontend build failure.' }
  }
  function Get-Command {
    param([string]$Name, $ErrorAction)
    return [pscustomobject]@{ Source = $nodePathForTests }
  }
  function Reset-Launcher {
    $script:States = @{ backend = 'ready'; frontend = 'ready'; relay = 'ready' }
    $script:ProxyReady = $true
    $script:SpawnRoles = New-Object 'System.Collections.Generic.List[string]'
    $script:SetupLabels = New-Object 'System.Collections.Generic.List[string]'
    $script:SetupSteps = New-Object 'System.Collections.Generic.List[object]'
    $script:StartupLog = $null
    $script:SpawnBackendMode = $null
    $script:SpawnFrontendMode = $null
    $script:FailBackendBuild = $false
    $script:FailFrontendBuild = $false
    $script:RunningBackendReleaseContract = $null
    $script:SourceReleaseReads = 0
    $script:AfterSetupReleaseContract = $null
    $script:FrontendSnapshotReady = $true
    $script:FrontendSnapshotChecks = New-Object 'System.Collections.Generic.List[object]'
  }
  Test-Case 'A conflicting inherited PORT fails before setup, logs or spawning' {
    Reset-Launcher
    $originalPort = $env:PORT
    try {
      $env:PORT = '8787'
      Assert-Equal (Invoke-AutoPhysicistStartup $fixtureRoot $false $false 1) 1 'conflicting override rejected'
      Assert-Equal $script:StartupLog $null 'no log created'
      Assert-Equal $script:SpawnRoles.Count 0 'no spawn'
      Assert-Equal $script:SetupLabels.Count 0 'no setup'
    } finally { $env:PORT = $originalPort }
  }
  Test-Case 'CheckOnly reports a missing service without setup or spawning' {
    Reset-Launcher
    $script:States.backend = 'missing'
    Assert-Equal (Invoke-AutoPhysicistStartup $fixtureRoot $false $true 1) 1 'exit code'
    Assert-Equal $script:SpawnRoles.Count 0 'spawn count'
    Assert-Equal $script:SetupLabels.Count 0 'setup count'
  }
  Test-Case 'CheckOnly reports ready services without creating startup logs' {
    Reset-Launcher
    Assert-Equal (Invoke-AutoPhysicistStartup $fixtureRoot $false $true 1) 0 'exit code'
    Assert-Equal $script:StartupLog $null 'no log mutation'
    Assert-Equal $script:SpawnRoles.Count 0 'spawn count'
  }
  Test-Case 'A different project conflict aborts before setup or spawning' {
    Reset-Launcher
    $script:States.frontend = 'conflict'
    $script:States.backend = 'missing'
    Assert-Equal (Invoke-AutoPhysicistStartup $fixtureRoot $false $false 1) 1 'exit code'
    Assert-Equal $script:SpawnRoles.Count 0 'spawn count'
    Assert-Equal $script:SetupLabels.Count 0 'setup count'
  }
  Test-Case 'A stale owned service aborts before dependency or Python setup and spawning' {
    Reset-Launcher
    $script:States.frontend = 'stale'
    $script:States.backend = 'missing'
    Assert-Equal (Invoke-AutoPhysicistStartup $fixtureRoot $false $false 1) 1 'stale release refused'
    Assert-Equal $script:SpawnRoles.Count 0 'no process spawn'
    Assert-Equal $script:SetupLabels.Count 0 'no dependency or Python setup'
  }
  Test-Case 'Repeated ready launcher calls reuse all services without spawning' {
    Reset-Launcher
    Assert-Equal (Invoke-AutoPhysicistStartup $fixtureRoot $false $false 1) 0 'first exit code'
    Assert-Equal (Invoke-AutoPhysicistStartup $fixtureRoot $false $false 1) 0 'repeat exit code'
    Assert-Equal $script:SpawnRoles.Count 0 'spawn count'
    Assert-Equal $script:SetupLabels.Count 0 'setup count'
  }
  Test-Case 'Only a missing backend is started; healthy frontend and relay are reused' {
    Reset-Launcher
    $script:States.backend = 'missing'
    Assert-Equal (Invoke-AutoPhysicistStartup $fixtureRoot $false $false 1) 0 'exit code'
    Assert-Equal ($script:SpawnRoles -join ',') 'backend' 'spawn roles'
    Assert-Equal (@($script:SetupLabels | Where-Object { $_ -like '*Python*' }).Count) 1 'Python setup'
    Assert-Equal (@($script:SetupLabels | Where-Object { $_ -eq 'Building the stable backend snapshot...' }).Count) 1 'fresh stable build despite existing dist'
    Assert-Equal $script:SpawnBackendMode 'stable' 'stable launch mode'
  }
  Test-Case 'A failed stable build starts no service and never falls back to watch' {
    Reset-Launcher
    $script:States.backend = 'missing'
    $script:States.frontend = 'missing'
    $script:FailBackendBuild = $true
    Assert-Equal (Invoke-AutoPhysicistStartup $fixtureRoot $false $false 1) 1 'build failure exit'
    Assert-Equal $script:SpawnRoles.Count 0 'no stale backend or other service spawn'
  }
  Test-Case 'Explicit watch startup skips the unused stable build' {
    Reset-Launcher
    $script:States.backend = 'missing'
    Assert-Equal (Invoke-AutoPhysicistStartup $fixtureRoot $false $false 1 'watch') 0 'watch exit'
    Assert-Equal $script:SpawnBackendMode 'watch' 'watch launch mode'
    Assert-Equal (@($script:SetupLabels | Where-Object { $_ -eq 'Building the stable backend snapshot...' }).Count) 0 'no unused build'
  }
  Test-Case 'Starting a missing frontend does not rebuild a healthy backend' {
    Reset-Launcher
    $script:States.frontend = 'missing'
    Assert-Equal (Invoke-AutoPhysicistStartup $fixtureRoot $false $false 1) 0 'exit code'
    Assert-Equal ($script:SpawnRoles -join ',') 'frontend' 'only missing frontend'
    Assert-Equal (@($script:SetupLabels | Where-Object { $_ -eq 'Building the stable backend snapshot...' }).Count) 0 'no rebuild of active backend'
    Assert-Equal (@($script:SetupLabels | Where-Object { $_ -like '*Python*' }).Count) 0 'no Python setup for active backend'
    Assert-Equal $script:SpawnFrontendMode 'stable' 'stable frontend default'
    $frontendBuilds = @($script:SetupSteps | Where-Object { $_.Label -eq 'Building the stable frontend snapshot...' })
    Assert-Equal $frontendBuilds.Count 1 'fresh stable frontend snapshot'
    Assert-Equal ($frontendBuilds[0].Arguments -join ' ') 'exec -- vite build' 'frontend-only build command'
  }
  Test-Case 'A failed stable frontend build starts none of the missing services' {
    Reset-Launcher
    $script:States.backend = 'missing'
    $script:States.frontend = 'missing'
    $script:States.relay = 'missing'
    $script:FailFrontendBuild = $true
    Assert-Equal (Invoke-AutoPhysicistStartup $fixtureRoot $false $false 1) 1 'frontend build failure exit'
    Assert-Equal (@($script:SetupLabels | Where-Object { $_ -eq 'Building the stable frontend snapshot...' }).Count) 1 'frontend build attempted'
    Assert-Equal $script:SpawnRoles.Count 0 'no backend, frontend, or relay spawn after build failure'
  }
  Test-Case 'A failed frontend-only build preserves the running backend' {
    Reset-Launcher
    $script:States.frontend = 'missing'
    $script:FailFrontendBuild = $true
    Assert-Equal (Invoke-AutoPhysicistStartup $fixtureRoot $false $false 1) 1 'frontend-only build failure exit'
    Assert-Equal $script:States.backend 'ready' 'active backend preserved'
    Assert-Equal (@($script:SetupLabels | Where-Object { $_ -eq 'Building the stable backend snapshot...' }).Count) 0 'no overwrite of backend build'
    Assert-Equal $script:SpawnRoles.Count 0 'no spawn after frontend failure'
  }
  Test-Case 'Explicit dev startup skips the unused stable frontend build' {
    Reset-Launcher
    $script:States.frontend = 'missing'
    $script:RunningBackendReleaseContract = $script:FixtureReleaseContract | ConvertTo-Json -Depth 5 | ConvertFrom-Json
    $script:RunningBackendReleaseContract.fingerprint = 'e' * 64
    Assert-Equal (Invoke-AutoPhysicistStartup $fixtureRoot $false $false 1 'stable' 'dev') 0 'development frontend exit'
    Assert-Equal ($script:SpawnRoles -join ',') 'frontend' 'only missing frontend'
    Assert-Equal $script:SpawnFrontendMode 'dev' 'explicit development frontend mode'
    Assert-Equal $script:ExpectedReleaseContract.fingerprint $script:FixtureReleaseContract.fingerprint 'development mode uses the current source release'
    Assert-Equal $script:SourceReleaseReads 2 'development source identity checked before and after setup'
    Assert-Equal (@($script:SetupLabels | Where-Object { $_ -eq 'Building the stable frontend snapshot...' }).Count) 0 'no unused frontend build'
    Assert-Equal (@($script:SetupLabels | Where-Object { $_ -eq 'Building the stable backend snapshot...' }).Count) 0 'no rebuild of active backend'
  }
  Test-Case 'A ready stable pair reuses its running release after source edits' {
    Reset-Launcher
    $script:RunningBackendReleaseContract = $script:FixtureReleaseContract | ConvertTo-Json -Depth 5 | ConvertFrom-Json
    $script:RunningBackendReleaseContract.fingerprint = 'e' * 64
    $script:RunningBackendReleaseContract.sourceFingerprint = 'f' * 64
    Assert-Equal (Invoke-AutoPhysicistStartup $fixtureRoot $false $false 1) 0 'existing stable release reused'
    Assert-Equal $script:ExpectedReleaseContract.fingerprint ('e' * 64) 'running backend release is the expected release'
    Assert-Equal $script:SourceReleaseReads 0 'active stable release does not recompute mutable source identity'
    Assert-Equal $script:SpawnRoles.Count 0 'no duplicate services'
    Assert-Equal $script:SetupLabels.Count 0 'no setup or build of an active release'
  }
  Test-Case 'A missing stable frontend reuses the snapshot pinned by its active backend' {
    Reset-Launcher
    $script:States.frontend = 'missing'
    $script:RunningBackendReleaseContract = $script:FixtureReleaseContract
    Assert-Equal (Invoke-AutoPhysicistStartup $fixtureRoot $false $false 1) 0 'matching snapshot accepted'
    Assert-Equal ($script:SpawnRoles -join ',') 'frontend' 'only frontend started'
    Assert-Equal $script:SpawnFrontendMode 'stable' 'stable snapshot selected'
    Assert-Equal $script:FrontendSnapshotChecks.Count 1 'existing snapshot checked'
    Assert-Equal $script:FrontendSnapshotChecks[0].ProjectRoot $fixtureRoot 'snapshot project identity'
    Assert-Equal $script:FrontendSnapshotChecks[0].Fingerprint $script:FixtureReleaseContract.fingerprint 'snapshot release binding'
    Assert-Equal (@($script:SetupLabels | Where-Object { $_ -eq 'Preparing matching frontend and backend release identities...' }).Count) 0 'no release identity overwrite'
    Assert-Equal (@($script:SetupLabels | Where-Object { $_ -like 'Building the stable * snapshot...' }).Count) 0 'no overwrite of active release artifacts'
  }
  Test-Case 'A missing pinned frontend snapshot aborts before setup or service spawning' {
    Reset-Launcher
    $script:States.frontend = 'missing'
    $script:States.relay = 'missing'
    $script:RunningBackendReleaseContract = $script:FixtureReleaseContract
    $script:FrontendSnapshotReady = $false
    Assert-Equal (Invoke-AutoPhysicistStartup $fixtureRoot $false $false 1) 1 'unavailable pinned snapshot refused'
    Assert-Equal $script:FrontendSnapshotChecks.Count 1 'snapshot checked'
    Assert-Equal $script:States.backend 'ready' 'active backend preserved'
    Assert-Equal $script:SetupLabels.Count 0 'no setup or release overwrite'
    Assert-Equal $script:SpawnRoles.Count 0 'no frontend or relay spawn'
  }
  Test-Case 'A pinned backend disappearing during startup is never replaced automatically' {
    Reset-Launcher
    $script:States.backend = 'missing'
    $script:States.frontend = 'missing'
    $script:RunningBackendReleaseContract = $script:FixtureReleaseContract
    Assert-Equal (Invoke-AutoPhysicistStartup $fixtureRoot $false $false 1) 1 'changed running backend refused'
    Assert-Equal $script:SetupLabels.Count 0 'no setup or rebuild after backend disappearance'
    Assert-Equal $script:SpawnRoles.Count 0 'no automatic backend replacement'
    Assert-Equal $script:FrontendSnapshotChecks.Count 0 'no frontend snapshot work after backend disappearance'
  }
  Test-Case 'Source edits during build prevent all new service spawns' {
    Reset-Launcher
    $script:States.backend = 'missing'
    $script:States.frontend = 'missing'
    $script:States.relay = 'missing'
    $script:AfterSetupReleaseContract = $script:FixtureReleaseContract | ConvertTo-Json -Depth 5 | ConvertFrom-Json
    $script:AfterSetupReleaseContract.fingerprint = 'e' * 64
    $script:AfterSetupReleaseContract.sourceFingerprint = 'f' * 64
    Assert-Equal (Invoke-AutoPhysicistStartup $fixtureRoot $false $false 1) 1 'source change after setup refused'
    Assert-Equal $script:SourceReleaseReads 2 'source identity checked before and after setup'
    Assert-Equal (@($script:SetupLabels | Where-Object { $_ -like 'Building the stable * snapshot...' }).Count) 2 'both snapshots built before the source changed'
    Assert-Equal $script:SpawnRoles.Count 0 'no mixed release service spawn'
  }
  Test-Case 'An existing starting service is waited on and never duplicated' {
    Reset-Launcher
    $script:States.backend = 'starting'
    Assert-Equal (Invoke-AutoPhysicistStartup $fixtureRoot $false $false 1) 1 'readiness timeout'
    Assert-Equal $script:SpawnRoles.Count 0 'spawn count'
    Assert-Equal $script:SetupLabels.Count 0 'setup count'
  }
  Test-Case 'A broken frontend proxy prevents successful startup' {
    Reset-Launcher
    $script:ProxyReady = $false
    Assert-Equal (Invoke-AutoPhysicistStartup $fixtureRoot $false $true 1) 1 'exit code'
    Assert-Equal $script:SpawnRoles.Count 0 'spawn count'
  }
  Test-Case 'A concurrent launcher mutex prevents duplicate startup work' {
    Reset-Launcher
    $script:States.backend = 'missing'
    $digest = [Security.Cryptography.SHA256]::Create()
    try {
      $key = [BitConverter]::ToString($digest.ComputeHash([Text.Encoding]::UTF8.GetBytes((Get-CanonicalProjectPath $fixtureRoot)))).Replace('-', '')
    } finally { $digest.Dispose() }
    $acquired = New-Object Threading.ManualResetEvent($false)
    $release = New-Object Threading.ManualResetEvent($false)
    $worker = [PowerShell]::Create()
    $null = $worker.AddScript({
      param($Name, $Acquired, $Release)
      $guard = New-Object Threading.Mutex($false, $Name)
      $owned = $false
      try {
        $owned = $guard.WaitOne(5000)
        if (-not $owned) { throw 'Test worker could not acquire launcher mutex.' }
        $null = $Acquired.Set()
        $null = $Release.WaitOne(10000)
      } finally {
        if ($owned) { $guard.ReleaseMutex() }
        $guard.Dispose()
      }
    }).AddArgument('Local\AutoPhysicistStartup-' + $key).AddArgument($acquired).AddArgument($release)
    $running = $worker.BeginInvoke()
    try {
      if (-not $acquired.WaitOne(5000)) { throw 'Test worker did not acquire mutex.' }
      Assert-Equal (Invoke-AutoPhysicistStartup $fixtureRoot $false $false 1) 1 'concurrent timeout'
      Assert-Equal $script:SpawnRoles.Count 0 'spawn count'
      Assert-Equal $script:SetupLabels.Count 0 'setup count'
    } finally {
      $null = $release.Set()
      $null = $worker.EndInvoke($running)
      $worker.Dispose()
      $acquired.Dispose()
      $release.Dispose()
    }
  }
  Write-Host ('All {0} offline launcher tests passed (PowerShell {1}).' -f $script:TestCount, $PSVersionTable.PSVersion)
} finally {
  $resolvedTemporaryRoot = [IO.Path]::GetFullPath($temporaryRoot)
  $expectedParent = [IO.Path]::GetFullPath([IO.Path]::GetTempPath()).TrimEnd('\', '/')
  if ([IO.Path]::GetDirectoryName($resolvedTemporaryRoot) -ne $expectedParent -or
      [IO.Path]::GetFileName($resolvedTemporaryRoot) -ne $testName) {
    throw 'Refusing cleanup outside the exact test fixture directory.'
  }
  Remove-Item -LiteralPath $resolvedTemporaryRoot -Recurse -Force
}
