param(
  [switch]$NoBrowser,
  [switch]$CheckOnly,
  [ValidateSet('stable', 'watch')][string]$BackendMode = 'stable',
  [ValidateSet('stable', 'dev')][string]$FrontendMode = 'stable',
  [ValidateRange(5, 600)][int]$StartupTimeoutSeconds = 120
)

# Windows PowerShell 5.1 compatible. Dot-sourcing exposes functions for tests.
$ErrorActionPreference = 'Stop'
. (Join-Path $PSScriptRoot 'local-runtime.ps1')
$script:LocalRuntimeProfile = Get-AutoPhysicistRuntimeProfile
$script:ExpectedReleaseContract = $null

function Get-ExpectedReleaseContract([string]$ProjectRoot) {
  $node = (Get-Command node.exe -ErrorAction Stop).Source
  $tool = Join-Path $ProjectRoot 'tools/release-contract.mjs'
  if (-not (Test-Path -LiteralPath $tool -PathType Leaf)) { throw 'The release contract tool is missing. Restore the complete project checkout before starting.' }
  $json = & $node $tool '--print' '--root' $ProjectRoot
  if ($LASTEXITCODE -ne 0) { throw 'The current source release identity could not be read. No service was started or stopped.' }
  $contract = ($json -join "`n") | ConvertFrom-Json
  if ($contract.schemaVersion -ne 'autophysicist-release-contract-v1' -or $contract.fingerprint -notmatch '^[a-f0-9]{64}$') {
    throw 'The current source release identity is invalid. No service was started or stopped.'
  }
  return $contract
}

function Test-ReleaseIdentity($Actual, $Expected) {
  if (-not $Actual -or -not $Expected) { return $false }
  foreach ($field in @('schemaVersion', 'application', 'packageVersion', 'fingerprint', 'sourceFingerprint', 'workflowFingerprint', 'capacityFingerprint', 'sourceFileCount')) {
    if ($Actual.$field -cne $Expected.$field) { return $false }
  }
  if (-not $Actual.modelCapacity) { return $false }
  foreach ($field in @('id', 'contextTokens', 'maxOutputTokens', 'safetyTokens', 'responseBytes', 'httpJsonBytes')) {
    if ($Actual.modelCapacity.$field -cne $Expected.modelCapacity.$field) { return $false }
  }
  return $true
}

function Get-CanonicalProjectPath([string]$Value) {
  $resolved = [IO.Path]::GetFullPath($Value).TrimEnd('\', '/')
  if (Test-Path -LiteralPath $resolved) {
    $resolved = (Get-Item -LiteralPath $resolved).FullName.TrimEnd('\', '/')
  }
  return $resolved.Replace('\', '/').ToLowerInvariant()
}

function Test-SameProject([string]$Left, [string]$Right) {
  if (-not $Left -or -not $Right) { return $false }
  return (Get-CanonicalProjectPath $Left) -eq (Get-CanonicalProjectPath $Right)
}

function Write-StartupMessage([string]$Message) {
  Write-Host $Message
  if ($script:StartupLog) {
    Add-Content -LiteralPath $script:StartupLog -Encoding UTF8 -Value ('[{0:O}] {1}' -f [DateTime]::Now, $Message)
  }
}

function New-LocalHttpClient {
  Add-Type -AssemblyName System.Net.Http
  $handler = New-Object System.Net.Http.HttpClientHandler
  $handler.UseProxy = $false
  $client = New-Object System.Net.Http.HttpClient($handler)
  $client.Timeout = [TimeSpan]::FromSeconds(2)
  return $client
}

function Get-LocalJson($Client, [string]$Url) {
  $response = $null
  try {
    $response = $Client.GetAsync($Url).GetAwaiter().GetResult()
    $body = $response.Content.ReadAsStringAsync().GetAwaiter().GetResult()
    $value = $null
    try { $value = $body | ConvertFrom-Json } catch { }
    return [pscustomobject]@{ Status = [int]$response.StatusCode; Value = $value }
  } catch {
    return [pscustomobject]@{ Status = 0; Value = $null }
  } finally {
    if ($response) { $response.Dispose() }
  }
}

function Test-ServiceProcess($Process, [string]$Role, [string]$ProjectRoot) {
  if ($Process.Name -ne 'node.exe' -or -not $Process.CommandLine) { return $false }
  $command = ($Process.CommandLine -replace '\\+', '/').ToLowerInvariant()
  $root = Get-CanonicalProjectPath $ProjectRoot
  # Legacy services lack identity endpoints. Require the exact project path and
  # expected entry point; never infer ownership from a port number alone.
  switch ($Role) {
    'frontend' {
      return ($command -match ([regex]::Escape($root + '/tools/stable-frontend.mjs') + '(?:"|\s|$)')) -or
        ($command.Contains($root + '/node_modules/') -and $command.Contains('/vite/bin/vite.js'))
    }
    'backend' {
      return ($command -match ([regex]::Escape($root + '/server/dist/index.js') + '(?:"|\s|$)')) -or
        ($command.Contains($root + '/server/node_modules/') -and
         $command.Contains('/tsx/') -and $command -match '\bsrc/index\.ts(?:"|\s|$)')
    }
    'relay' { return $command.Contains($root + '/tools/live-api-relay.mjs') }
  }
  return $false
}

function Get-BackendRuntimeMode($Owners, [string]$ProjectRoot) {
  $modes = @($Owners | ForEach-Object {
    if (Test-ServiceProcess $_ 'backend' $ProjectRoot) {
      $command = ($_.CommandLine -replace '\\+', '/').ToLowerInvariant()
      if ($command -match ([regex]::Escape((Get-CanonicalProjectPath $ProjectRoot) + '/server/dist/index.js') + '(?:"|\s|$)')) { 'stable' }
      elseif ($command -match '(?:^|\s|\")watch(?:\"|\s|$)') { 'watch' }
      else { 'source' }
    }
  } | Select-Object -Unique)
  if ($modes.Count -eq 1) { return $modes[0] }
  return 'unknown'
}

function Test-ReleasePositiveInteger($Value) {
  if (-not ($Value -is [int] -or $Value -is [long] -or $Value -is [double] -or $Value -is [decimal])) { return $false }
  return $Value -gt 0 -and $Value -le 9007199254740991 -and [Math]::Truncate([double]$Value) -eq $Value
}

function Get-RunningBackendReleaseContract($Client, [string]$ProjectRoot) {
  # A verified stable backend owns the running release, not the mutable source
  # checkout. Do not pin an unverified port, a watch process, or a partial identity.
  $listeners = @(Get-NetTCPConnection -State Listen -LocalPort $script:LocalRuntimeProfile.backendPort -ErrorAction SilentlyContinue)
  if (-not $listeners.Count) { return $null }
  $ownerIds = @($listeners | Select-Object -ExpandProperty OwningProcess -Unique)
  $owners = @(Get-CimInstance Win32_Process | Where-Object { $ownerIds -contains $_.ProcessId })
  if (-not $owners.Count -or @($owners | Where-Object { -not (Test-ServiceProcess $_ 'backend' $ProjectRoot) }).Count -or
      (Get-BackendRuntimeMode $owners $ProjectRoot) -ne 'stable') { return $null }
  $probe = Get-LocalJson $Client ('http://127.0.0.1:{0}/api/health' -f $script:LocalRuntimeProfile.backendPort)
  $value = $probe.Value
  if ($probe.Status -ne 200 -or -not $value -or $value.ok -ne $true -or $value.status -eq 'incompatible' -or
      $value.service -ne 'autophysicist' -or $value.role -ne 'backend' -or -not (Test-SameProject $value.projectRoot $ProjectRoot)) { return $null }
  $contract = $value.releaseContract
  if (-not $contract -or $contract.schemaVersion -cne 'autophysicist-release-contract-v1' -or $contract.application -cne 'autophysicist' -or
      $contract.packageVersion -isnot [string] -or -not $contract.packageVersion -or -not $contract.modelCapacity -or
      $contract.modelCapacity.id -isnot [string] -or -not $contract.modelCapacity.id -or
      -not (Test-ReleasePositiveInteger $contract.sourceFileCount)) { return $null }
  foreach ($field in @('fingerprint', 'sourceFingerprint', 'workflowFingerprint', 'capacityFingerprint')) {
    if ($contract.$field -cnotmatch '^[a-f0-9]{64}$') { return $null }
  }
  foreach ($field in @('contextTokens', 'maxOutputTokens', 'safetyTokens', 'responseBytes', 'httpJsonBytes')) {
    if (-not (Test-ReleasePositiveInteger $contract.modelCapacity.$field)) { return $null }
  }
  if ($contract.modelCapacity.contextTokens -le ($contract.modelCapacity.maxOutputTokens + $contract.modelCapacity.safetyTokens)) { return $null }
  return $contract
}

function Test-FrontendSnapshot([string]$ProjectRoot, [string]$Fingerprint) {
  $node = (Get-Command node.exe -ErrorAction Stop).Source
  $tool = Join-Path $ProjectRoot 'tools/stable-frontend.mjs'
  if (-not (Test-Path -LiteralPath $tool -PathType Leaf)) { return $false }
  # Availability checks are read-only: no build, cache creation, or research write.
  $previousPreference = $ErrorActionPreference
  try {
    $ErrorActionPreference = 'Continue'
    $null = & $node $tool '--check' '--root' $ProjectRoot '--expected-release' $Fingerprint 2>$null
    return $LASTEXITCODE -eq 0
  } finally { $ErrorActionPreference = $previousPreference }
}

function Get-ServiceState($Client, $Service, [string]$ProjectRoot) {
  $listeners = @(Get-NetTCPConnection -State Listen -LocalPort $Service.Port -ErrorAction SilentlyContinue)
  if ($listeners.Count -eq 0) {
    $starting = @(Get-CimInstance Win32_Process -Filter "Name = 'node.exe'" | Where-Object {
      Test-ServiceProcess $_ $Service.Role $ProjectRoot
    })
    if ($starting.Count) {
      return [pscustomobject]@{ State = 'starting'; Detail = 'An existing process is starting; waiting for its listener.' }
    }
    return [pscustomobject]@{ State = 'missing'; Detail = 'No service is listening.' }
  }
  $probe = Get-LocalJson $Client ('http://127.0.0.1:{0}{1}' -f $Service.Port, $Service.HealthPath)
  $value = $probe.Value
  $owners = @()
  if ($Service.Role -eq 'relay') {
    $matches = $value -and $value.model -eq 'codex-live' -and
      (Test-SameProject $value.runtimeRoot (Join-Path $ProjectRoot 'app-data/live-api/codex'))
    if ($value -and $value.runtimeRoot -and -not $matches) {
      return [pscustomobject]@{ State = 'conflict'; Detail = 'The relay belongs to another project or model.' }
    }
  } else {
    $matches = $value -and $value.service -eq 'autophysicist' -and
      $value.role -eq $Service.Role -and (Test-SameProject $value.projectRoot $ProjectRoot)
    if ($value -and $value.service -and -not $matches) {
      return [pscustomobject]@{ State = 'conflict'; Detail = 'The port belongs to another service or project.' }
    }
  }
  if (-not $matches) {
    $ownerIds = @($listeners | Select-Object -ExpandProperty OwningProcess -Unique)
    $owners = @(Get-CimInstance Win32_Process | Where-Object { $ownerIds -contains $_.ProcessId })
    $matches = $owners.Count -gt 0 -and @($owners | Where-Object {
      -not (Test-ServiceProcess $_ $Service.Role $ProjectRoot)
    }).Count -eq 0
  }
  if (-not $matches) {
    return [pscustomobject]@{ State = 'conflict'; Detail = ('Port owner PID(s): ' + (($listeners.OwningProcess | Select-Object -Unique) -join ', ')) }
  }
  if ($script:ExpectedReleaseContract -and $Service.Role -ne 'relay' -and $value -and
      ((-not (Test-ReleaseIdentity $value.releaseContract $script:ExpectedReleaseContract)) -or $value.status -eq 'incompatible')) {
    return [pscustomobject]@{ State = 'stale'; Detail = 'This owned service has a missing or different source/workflow/API-capacity release identity. Stop at a safe checkpoint, run npm run build, restart with start_autophysicist, then reload. Existing processes were preserved; no dependency or Python setup was started.' }
  }
  if ($probe.Status -eq 200 -and $value -and
      ($value.ok -eq $true -or ($Service.Role -eq 'relay' -and $value.mode -eq 'human_in_the_loop'))) {
    if ($Service.Role -eq 'backend') {
      if (-not $owners.Count) {
        $ownerIds = @($listeners | Select-Object -ExpandProperty OwningProcess -Unique)
        $owners = @(Get-CimInstance Win32_Process | Where-Object { $ownerIds -contains $_.ProcessId })
      }
      $mode = Get-BackendRuntimeMode $owners $ProjectRoot
      $detail = 'The backend is ready; observed runtime mode: ' + $mode + '.'
      if ($mode -eq 'watch') { $detail += ' Hot reload can interrupt active research. Existing process preserved; switch modes only at a safe checkpoint.' }
      elseif ($mode -eq 'source') { $detail += ' Source execution may be managed by a hot-reload parent. Existing process preserved; stable mode is not confirmed.' }
      return [pscustomobject]@{ State = 'ready'; RuntimeMode = $mode; Detail = $detail }
    }
    return [pscustomobject]@{ State = 'ready'; Detail = 'The service belongs to this project and is ready.' }
  }
  if ($Service.Role -eq 'frontend' -and -not ($value -and $value.service)) {
    if ($script:ExpectedReleaseContract) {
      return [pscustomobject]@{ State = 'stale'; Detail = 'The owned frontend has no release identity. Rebuild and restart at a safe checkpoint; legacy identity fallback is disabled.' }
    }
    $page = Get-LocalJson $Client ('http://127.0.0.1:{0}/' -f $Service.Port)
    if ($page.Status -eq 200) {
      return [pscustomobject]@{ State = 'ready'; Detail = 'Reusing the verified legacy frontend process.' }
    }
  }
  return [pscustomobject]@{ State = 'starting'; Detail = ('Waiting for readiness (HTTP ' + $probe.Status + ').') }
}

function Test-ProxyReady($Client, [string]$ProjectRoot, [int]$FrontendPort = $script:LocalRuntimeProfile.frontendPort) {
  $probe = Get-LocalJson $Client ('http://127.0.0.1:{0}/api/health' -f $FrontendPort)
  if ($probe.Status -ne 200 -or -not $probe.Value -or $probe.Value.ok -ne $true) { return $false }
  if ($script:ExpectedReleaseContract -and -not (Test-ReleaseIdentity $probe.Value.releaseContract $script:ExpectedReleaseContract)) { return $false }
  if ($probe.Value.service) {
    return $probe.Value.service -eq 'autophysicist' -and $probe.Value.role -eq 'backend' -and
      (Test-SameProject $probe.Value.projectRoot $ProjectRoot)
  }
  return $true # The caller has already verified the legacy listener's owner.
}

function Start-LocalService($Service, [string]$ProjectRoot, [string]$NodePath, [string]$LogDirectory, [ValidateSet('stable', 'watch')][string]$SelectedBackendMode = 'stable', [ValidateSet('stable', 'dev')][string]$SelectedFrontendMode = 'stable') {
  $stamp = '{0:yyyyMMdd-HHmmss}-{1}' -f [DateTime]::Now, $PID
  $outLog = Join-Path $LogDirectory ($Service.Role + '-' + $stamp + '.out.log')
  $errLog = Join-Path $LogDirectory ($Service.Role + '-' + $stamp + '.err.log')
  switch ($Service.Role) {
    'backend' {
      $cwd = Join-Path $ProjectRoot 'server'
      if ($SelectedBackendMode -eq 'watch') {
        $arguments = @((Join-Path $cwd 'node_modules/tsx/dist/cli.mjs'), 'watch', 'src/index.ts')
      } else {
        $arguments = @((Join-Path $cwd 'dist/index.js'))
        if (-not (Test-Path -LiteralPath $arguments[0] -PathType Leaf)) {
          throw 'The compiled backend entry is missing. Backend build must succeed before stable startup.'
        }
      }
      Write-StartupMessage ('Backend launch mode: {0}; entry point: {1}' -f $SelectedBackendMode, $arguments[0])
    }
    'frontend' {
      $cwd = $ProjectRoot
      if ($SelectedFrontendMode -eq 'dev') {
        $arguments = @((Join-Path $ProjectRoot 'node_modules/vite/bin/vite.js'), '--host', '127.0.0.1', '--port', [string]$script:LocalRuntimeProfile.frontendPort, '--strictPort')
      } else {
        if (-not $script:ExpectedReleaseContract -or $script:ExpectedReleaseContract.fingerprint -cnotmatch '^[a-f0-9]{64}$') {
          throw 'A verified backend release identity is required before stable frontend startup.'
        }
        $arguments = @((Join-Path $ProjectRoot 'tools/stable-frontend.mjs'), '--root', $ProjectRoot,
          '--port', [string]$script:LocalRuntimeProfile.frontendPort, '--backend-port', [string]$script:LocalRuntimeProfile.backendPort,
          '--expected-release', $script:ExpectedReleaseContract.fingerprint)
      }
      Write-StartupMessage ('Frontend launch mode: {0}; entry point: {1}' -f $SelectedFrontendMode, $arguments[0])
    }
    'relay' {
      $cwd = $ProjectRoot
      $arguments = @((Join-Path $ProjectRoot 'tools/live-api-relay.mjs'), ('--port=' + $script:LocalRuntimeProfile.relayPort), '--model=codex-live', '--name=Codex-Live', ('--runtime=' + (Join-Path $ProjectRoot 'app-data/live-api/codex')))
    }
    default { throw 'Unknown service role.' }
  }
  $quotedArguments = ($arguments | ForEach-Object { '"' + $_ + '"' }) -join ' '
  $child = Start-Process -FilePath $NodePath -ArgumentList $quotedArguments -WorkingDirectory $cwd -WindowStyle Hidden -PassThru -RedirectStandardOutput $outLog -RedirectStandardError $errLog
  Write-StartupMessage ('Started {0} (PID {1}). Logs: {2} / {3}' -f $Service.Role, $child.Id, $outLog, $errLog)
  return $child
}

function Invoke-SetupStep([string]$Executable, [string[]]$Arguments, [string]$Label) {
  Write-StartupMessage $Label
  $previousPreference = $ErrorActionPreference
  try {
    $ErrorActionPreference = 'Continue'
    & $Executable @Arguments >> $script:StartupLog 2>&1
    $code = $LASTEXITCODE
  } finally { $ErrorActionPreference = $previousPreference }
  if ($code -ne 0) { throw ($Label + ' failed. See ' + $script:StartupLog) }
}

function Invoke-AutoPhysicistStartup([string]$ProjectRoot, [bool]$OpenBrowser, [bool]$InspectOnly, [int]$TimeoutSeconds, [ValidateSet('stable', 'watch')][string]$SelectedBackendMode = 'stable', [ValidateSet('stable', 'dev')][string]$SelectedFrontendMode = 'stable') {
  $script:StartupLog = $null
  $services = @(
    [pscustomobject]@{ Role = 'backend'; Port = $script:LocalRuntimeProfile.backendPort; HealthPath = '/api/health' },
    [pscustomobject]@{ Role = 'frontend'; Port = $script:LocalRuntimeProfile.frontendPort; HealthPath = '/__autophysicist' },
    [pscustomobject]@{ Role = 'relay'; Port = $script:LocalRuntimeProfile.relayPort; HealthPath = '/__status' }
  )
  $client = New-LocalHttpClient
  $mutex = $null
  $ownsMutex = $false
  try {
    if ($env:PORT -and $env:PORT -ne [string]$script:LocalRuntimeProfile.backendPort) {
      throw 'PORT differs from shared/local-runtime.json. Clear the override before using the coordinated launcher. No process was stopped.'
    }
    $script:ExpectedReleaseContract = $null
    if (-not $InspectOnly) {
      $digest = [Security.Cryptography.SHA256]::Create()
      try { $key = [BitConverter]::ToString($digest.ComputeHash([Text.Encoding]::UTF8.GetBytes((Get-CanonicalProjectPath $ProjectRoot)))).Replace('-', '') } finally { $digest.Dispose() }
      $mutex = New-Object Threading.Mutex($false, ('Local\AutoPhysicistStartup-' + $key))
      try { $ownsMutex = $mutex.WaitOne(0) } catch [Threading.AbandonedMutexException] { $ownsMutex = $true }
      if (-not $ownsMutex) {
        Write-Host 'Another launcher is preparing this project. Waiting for it to finish...'
        try { $ownsMutex = $mutex.WaitOne([TimeSpan]::FromSeconds($TimeoutSeconds)) } catch [Threading.AbandonedMutexException] { $ownsMutex = $true }
        if (-not $ownsMutex) { throw 'Another launcher is still preparing the project. Check its window before retrying.' }
      }
      $logDirectory = Join-Path $ProjectRoot '.runtime/startup'
      New-Item -ItemType Directory -Path $logDirectory -Force | Out-Null
      $script:StartupLog = Join-Path $logDirectory ('launcher-{0:yyyyMMdd-HHmmss}-{1}.log' -f [DateTime]::Now, $PID)
      Write-StartupMessage ('Project: ' + $ProjectRoot)
      Write-StartupMessage ('Requested backend mode for a missing service: ' + $SelectedBackendMode + '. Existing services are never restarted automatically.')
      Write-StartupMessage ('Requested frontend mode for a missing service: ' + $SelectedFrontendMode + '.')
    }
    $runningRelease = $null
    if ($SelectedFrontendMode -eq 'stable') { $runningRelease = Get-RunningBackendReleaseContract $client $ProjectRoot }
    if ($runningRelease) {
      $script:ExpectedReleaseContract = $runningRelease
      Write-StartupMessage ('Preserving the verified running backend release: ' + $runningRelease.fingerprint + '. Source edits do not replace an active release.')
    } else { $script:ExpectedReleaseContract = Get-ExpectedReleaseContract $ProjectRoot }
    $states = @{}
    foreach ($service in $services) {
      $state = Get-ServiceState $client $service $ProjectRoot
      $states[$service.Role] = $state
      Write-StartupMessage ('{0} (port {1}): {2}. {3}' -f $service.Role, $service.Port, $state.State, $state.Detail)
      if ($state.State -eq 'conflict') {
        throw ('Port {0} is occupied by another service. No process was stopped. Close the other project or choose its launcher. {1}' -f $service.Port, $state.Detail)
      }
      if ($state.State -eq 'stale') { throw ('Release mismatch on ' + $service.Role + '. ' + $state.Detail) }
    }
    if ($InspectOnly) {
      if (@($states.Values | Where-Object { $_.State -ne 'ready' }).Count -or -not (Test-ProxyReady $client $ProjectRoot)) { return 1 }
      Write-StartupMessage 'The frontend, backend, relay, and frontend API connection are ready.'
      return 0
    }
    $missing = @($services | Where-Object { $states[$_.Role].State -eq 'missing' })
    if ($runningRelease -and $states['backend'].State -ne 'ready') {
      throw 'The verified running backend changed during startup. No replacement was attempted; retry after confirming its safe checkpoint and service status.'
    }
    if ($runningRelease -and @($missing | Where-Object { $_.Role -eq 'frontend' }).Count -and
        -not (Test-FrontendSnapshot $ProjectRoot $runningRelease.fingerprint)) {
      throw 'No verified frontend snapshot matches the running backend. No build or service replacement was attempted. At a safe research checkpoint, build and restart the matching backend and frontend with start_autophysicist. Existing processes and research records were preserved.'
    }
    if ($missing.Count) {
      $node = (Get-Command node.exe -ErrorAction Stop).Source
      $versionText = & $node --version
      if ($LASTEXITCODE -ne 0 -or [version]($versionText.Trim().TrimStart('v')) -lt [version]'20.19.0') {
        throw 'Node.js 20.19 or newer is required.'
      }
      if (-not $runningRelease) {
      $npm = (Get-Command npm.cmd -ErrorAction Stop).Source
      Push-Location $ProjectRoot
      try {
        if (@($missing | Where-Object { $_.Role -eq 'backend' }).Count) {
          $python = (Get-Command python.exe -ErrorAction Stop).Source
          Invoke-SetupStep $python @('tools/bootstrap_python_environment.py', '--install') 'Preparing the project Python environment...'
        }
        if (-not (Test-Path -LiteralPath (Join-Path $ProjectRoot 'node_modules'))) {
          Invoke-SetupStep $npm @('ci') 'Installing frontend dependencies...'
        }
        if (-not (Test-Path -LiteralPath (Join-Path $ProjectRoot 'server/node_modules'))) {
          Invoke-SetupStep $npm @('--prefix', 'server', 'ci') 'Installing backend dependencies...'
        }
        Invoke-SetupStep $npm @('run', 'check:dependencies') 'Checking installed dependencies...'
        Invoke-SetupStep $npm @('run', 'release:prepare') 'Preparing matching frontend and backend release identities...'
        if ($SelectedBackendMode -eq 'stable' -and @($missing | Where-Object { $_.Role -eq 'backend' }).Count) {
          # Compile on every new stable launch, including when dist already
          # exists. A failed build must never launch stale scientific code.
          Invoke-SetupStep $npm @('--prefix', 'server', 'run', 'build') 'Building the stable backend snapshot...'
        }
        if ($SelectedFrontendMode -eq 'stable' -and @($missing | Where-Object { $_.Role -eq 'frontend' }).Count) {
          Invoke-SetupStep $npm @('exec', '--', 'vite', 'build') 'Building the stable frontend snapshot...'
        }
      } finally { Pop-Location }
      if (-not (Test-ReleaseIdentity $script:ExpectedReleaseContract (Get-ExpectedReleaseContract $ProjectRoot))) {
        throw 'Source changed while preparing startup. No new service was launched; finish the edits and retry from a safe checkpoint.'
      }
      }
      foreach ($service in $missing) {
        # Dependency setup can take time. Recheck ownership immediately before
        # spawning; the backend additionally claims its socket before storage.
        $fresh = Get-ServiceState $client $service $ProjectRoot
        if ($fresh.State -eq 'conflict') { throw ('Port conflict before starting ' + $service.Role + '. ' + $fresh.Detail) }
        if ($fresh.State -eq 'stale') { throw ('Release mismatch before starting ' + $service.Role + '. ' + $fresh.Detail) }
        if ($fresh.State -eq 'missing') { $null = Start-LocalService $service $ProjectRoot $node $logDirectory $SelectedBackendMode $SelectedFrontendMode }
      }
    }
    Write-StartupMessage ('Waiting up to {0} seconds for all services and the frontend API connection...' -f $TimeoutSeconds)
    $deadline = [DateTime]::UtcNow.AddSeconds($TimeoutSeconds)
    $lastStatus = ''
    do {
      $ready = $true
      $statusParts = @()
      foreach ($service in $services) {
        $state = Get-ServiceState $client $service $ProjectRoot
        $statusParts += $service.Role + '=' + $state.State
        if ($state.State -eq 'conflict') { throw ('Port conflict while waiting for ' + $service.Role + '. ' + $state.Detail) }
        if ($state.State -eq 'stale') { throw ('Release mismatch while waiting for ' + $service.Role + '. ' + $state.Detail) }
        if ($state.State -ne 'ready') { $ready = $false }
      }
      $status = $statusParts -join ', '
      if ($status -ne $lastStatus) { Write-StartupMessage $status; $lastStatus = $status }
      if ($ready -and (Test-ProxyReady $client $ProjectRoot)) {
        $frontendUrl = 'http://127.0.0.1:' + $script:LocalRuntimeProfile.frontendPort
        Write-StartupMessage ('AutoPhysicist is ready: ' + $frontendUrl)
        if ($OpenBrowser) { Start-Process $frontendUrl }
        Write-StartupMessage 'New services run in the background. This launcher window can be closed; keep any reused older server window open.'
        return 0
      }
      Start-Sleep -Milliseconds 750
    } while ([DateTime]::UtcNow -lt $deadline)
    throw ('Startup did not become ready within {0} seconds ({1}). Logs: {2}. Existing processes were preserved; rerunning this launcher will recheck them.' -f $TimeoutSeconds, $lastStatus, $logDirectory)
  } catch {
    Write-StartupMessage ('Startup failed: ' + $_.Exception.Message)
    if ($script:StartupLog) { Write-Host ('Diagnostic log: ' + $script:StartupLog) }
    return 1
  } finally {
    $client.Dispose()
    if ($ownsMutex) { $mutex.ReleaseMutex() }
    if ($mutex) { $mutex.Dispose() }
  }
}

if ($MyInvocation.InvocationName -ne '.') {
  $project = [IO.Path]::GetFullPath((Join-Path $PSScriptRoot '..'))
  $result = Invoke-AutoPhysicistStartup $project (-not $NoBrowser.IsPresent) $CheckOnly.IsPresent $StartupTimeoutSeconds $BackendMode $FrontendMode
  exit $result
}
