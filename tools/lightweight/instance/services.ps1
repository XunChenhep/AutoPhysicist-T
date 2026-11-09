<#
  Start, stop or inspect the backend, relay and frontend of ONE isolated AutoPhysicist instance
  produced by tools/lightweight/instance/deploy.mjs.

  Parametrized successor of .codex-tmp/adverse-synthesis-deployment-20260923/services.ps1.
  - Windows PowerShell 5.1 entrypoint; preserve its UTF-8 BOM when editing.
    Non-ASCII paths (for example the repository path) are accepted only through -InstanceRoot.
  - Ports are read from <InstanceRoot>\shared\local-runtime.json (the instance's own profile)
    and cross-checked with <InstanceRoot>\.lightweight-instance\deploy-record.json.
  - Ports of other instances (5174-5176, 8788-8790, 9803-9805) are refused outright.
  - start records spawn-anchored native creation times and command hashes. stop verifies all
    top-role pins, root/entry/listener checks, then terminates only the SAME held native handles.
    PPID-only children are observations, NEVER termination targets. Old birthless records refuse.
  - Never uses start_autophysicist.bat and never adopts or kills a foreign listener.

  Usage:
    powershell -NoProfile -ExecutionPolicy Bypass -File services.ps1 -Action start  -InstanceRoot <dir> [-ServiceConfig <json>]
    powershell -NoProfile -ExecutionPolicy Bypass -File services.ps1 -Action status -InstanceRoot <dir>
    powershell -NoProfile -ExecutionPolicy Bypass -File services.ps1 -Action stop   -InstanceRoot <dir>
    powershell -NoProfile -ExecutionPolicy Bypass -File services.ps1 -Action config -InstanceRoot <dir> [-ServiceConfig <json>]

  -ServiceConfig (M8, blind runs; written by tools/lightweight/blind/prepare-run.mjs) is a JSON file with
    environment: variables set for the three services (names AP_*, never AP_LIVE_RELAY_RETENTION_*; for
                 example AP_LIGHTWEIGHT_FLOW, the timeout chain and the relay key variable),
    relay: { model, name, runtime }: the relay's --model, --name and --runtime (inside the instance root).
    With it, every AP_LIVE_RELAY_RETENTION_* variable is removed before the services start (no retention).
    Without it, start behaves as in M1 (relay --model=codex-live, runtime app-data\live-api\codex).

  -Action config starts nothing: it resolves the ports and the service config exactly as start does, applies the
    environment to this PowerShell process only (as start does before it starts the services, which inherit it),
    and prints what the services would get: each configured variable read back from the process environment,
    the removed retention variables, the retention variables left (none), and the relay command line.
    (server/tests/lightweight/blindDeployment.test.ts runs it.)
#>
param(
  [Parameter(Mandatory = $true)][ValidateSet('start', 'stop', 'status', 'config')][string]$Action,
  [Parameter(Mandatory = $true)][string]$InstanceRoot,
  [string]$StateDirectory,
  [int]$TimeoutSeconds = 120,
  [string]$NodePath,
  [string]$ServiceConfig
)
$ErrorActionPreference = 'Stop'

$ProtectedPorts = @(5174, 5175, 5176, 8788, 8789, 8790, 9803, 9804, 9805)
$Root = [IO.Path]::GetFullPath($InstanceRoot).TrimEnd('\')
if (-not (Test-Path -LiteralPath (Join-Path $Root 'shared\local-runtime.json') -PathType Leaf)) { throw 'Not an instance root: shared\local-runtime.json is missing.' }
if (-not $StateDirectory) { $StateDirectory = Join-Path $Root '.lightweight-instance\services' }
$StateDirectory = [IO.Path]::GetFullPath($StateDirectory)
$StateFile = Join-Path $StateDirectory 'started-processes.json'
$Utf8NoBom = New-Object Text.UTF8Encoding($false)

function Write-Utf8Json([string]$Path, $Value) {
  $json = $Value | ConvertTo-Json -Depth 8
  [IO.File]::WriteAllText($Path, $json + "`n", $Utf8NoBom)
}
function Read-Utf8Json([string]$Path) {
  $text = [IO.File]::ReadAllText($Path, $Utf8NoBom)
  if ($text.Length -gt 0 -and [int]$text[0] -eq 0xFEFF) { $text = $text.Substring(1) }
  return $text | ConvertFrom-Json
}
function Get-InstancePorts {
  $runtimeJson = Read-Utf8Json (Join-Path $Root 'shared\local-runtime.json')
  $ports = @([int]$runtimeJson.frontendPort, [int]$runtimeJson.backendPort, [int]$runtimeJson.relayPort)
  foreach ($port in $ports) { if ($ProtectedPorts -contains $port) { throw ('Port ' + $port + ' belongs to another instance; refused.') } }
  if (@($ports | Select-Object -Unique).Count -ne 3) { throw 'Instance ports must be distinct.' }
  $recordPath = Join-Path $Root '.lightweight-instance\deploy-record.json'
  if (Test-Path -LiteralPath $recordPath -PathType Leaf) {
    $record = Read-Utf8Json $recordPath
    if ($record.ports.frontendPort -ne $ports[0] -or $record.ports.backendPort -ne $ports[1] -or $record.ports.relayPort -ne $ports[2]) {
      throw 'shared\local-runtime.json ports differ from the deploy record; refusing.'
    }
  }
  return [pscustomobject]@{ frontendPort = $ports[0]; backendPort = $ports[1]; relayPort = $ports[2] }
}
function Get-Roles($Ports) {
  return @(
    [pscustomobject]@{ role = 'backend';  port = $Ports.backendPort;  entry = (Join-Path $Root 'server\dist\index.js');        health = '/api/health' },
    [pscustomobject]@{ role = 'relay';    port = $Ports.relayPort;    entry = (Join-Path $Root 'tools\live-api-relay.mjs');    health = '/__status' },
    [pscustomobject]@{ role = 'frontend'; port = $Ports.frontendPort; entry = (Join-Path $Root 'tools\stable-frontend.mjs');   health = '/__autophysicist' }
  )
}
function Get-Listener([int]$Port) {
  return @(Get-NetTCPConnection -State Listen -LocalPort $Port -ErrorAction SilentlyContinue)
}
function Get-ProcessInfo([int]$ProcessId) {
  return Get-CimInstance Win32_Process -Filter ('ProcessId=' + $ProcessId) -ErrorAction Stop
}
function Test-Contains([string]$Text, [string]$Part) {
  if (-not $Text) { return $false }
  return $Text.IndexOf($Part, [StringComparison]::OrdinalIgnoreCase) -ge 0
}
function Get-InstanceNodeProcesses {
  return @(Get-CimInstance Win32_Process -Filter "Name='node.exe'" -ErrorAction Stop | Where-Object { Test-Contains $_.CommandLine $Root })
}
function Initialize-OwnedNative {
  if ('ApInstanceOwnedProcess' -as [type]) { return }
  Add-Type -TypeDefinition @'
using System;
using System.Text;
using System.Runtime.InteropServices;
public static class ApInstanceOwnedProcess {
  [StructLayout(LayoutKind.Sequential)] public struct FT { public uint Low; public uint High; }
  [DllImport("kernel32.dll", SetLastError=true)] public static extern IntPtr OpenProcess(uint access, bool inherit, int pid);
  [DllImport("kernel32.dll", SetLastError=true)] public static extern bool GetProcessTimes(IntPtr h, out FT c, out FT e, out FT k, out FT u);
  [DllImport("kernel32.dll", CharSet=CharSet.Unicode, SetLastError=true)] public static extern bool QueryFullProcessImageName(IntPtr h, uint flags, StringBuilder value, ref uint size);
  [DllImport("kernel32.dll", SetLastError=true)] public static extern bool GetExitCodeProcess(IntPtr h, out uint code);
  [DllImport("kernel32.dll", SetLastError=true)] public static extern bool TerminateProcess(IntPtr h, uint code);
  [DllImport("kernel32.dll")] public static extern uint WaitForSingleObject(IntPtr h, uint milliseconds);
  [DllImport("kernel32.dll")] public static extern bool CloseHandle(IntPtr h);
  public static long Ticks(FT t) { return ((long)t.High << 32) | t.Low; }
}
'@
}
function Same-OwnedPath([string]$A,[string]$B) {
  return $A -and $B -and [string]::Equals([IO.Path]::GetFullPath($A),[IO.Path]::GetFullPath($B),[StringComparison]::OrdinalIgnoreCase)
}
function Command-Sha([string]$Command) {
  $algorithm=[Security.Cryptography.SHA256]::Create()
  try { return [BitConverter]::ToString($algorithm.ComputeHash($Utf8NoBom.GetBytes($Command))).Replace('-','').ToLowerInvariant() }
  finally { $algorithm.Dispose() }
}
$script:SafetySequence = 0
function Safety-Problem([string]$Message) {
  if ($Message -cmatch '^[A-Z][A-Z0-9_]{0,110}$') { return $Message }
  return 'INSTANCE_PROCESS_OPERATION_FAILED'
}
function Assert-PlainSafetyDirectory([bool]$RequireExisting=$true) {
  if ($StateDirectory.StartsWith('\\')) { throw 'SAFETY_UNC_OR_NAMESPACE_REFUSED' }
  if ($StateDirectory.TrimEnd('\') -ceq [IO.Path]::GetPathRoot($StateDirectory).TrimEnd('\')) { throw 'SAFETY_DRIVE_ROOT_REFUSED' }
  $current=$StateDirectory.TrimEnd('\')
  while ($current) {
    if (Test-Path -LiteralPath $current) {
      $item=Get-Item -LiteralPath $current -Force -ErrorAction Stop
      if (-not $item.PSIsContainer -or (($item.Attributes -band [IO.FileAttributes]::ReparsePoint) -ne 0)) { throw 'SAFETY_DIRECTORY_NOT_PLAIN' }
    } elseif ($RequireExisting) { throw 'SAFETY_DIRECTORY_MISSING' }
    $current=[IO.Path]::GetDirectoryName($current.TrimEnd('\'))
  }
}
function Write-SafetyNew([string]$Leaf,$Value) {
  if ($Leaf -cnotmatch '^[a-z][a-z0-9.-]*\.json$') { throw 'SAFETY_FILE_NAME_REFUSED' }
  Assert-PlainSafetyDirectory
  $destination=Join-Path $StateDirectory $Leaf
  if (Test-Path -LiteralPath $destination) { throw 'SAFETY_EVIDENCE_ALREADY_EXISTS' }
  $bytes=$Utf8NoBom.GetBytes(($Value | ConvertTo-Json -Depth 12)+"`n")
  $partial=Join-Path $StateDirectory ('services-safety-partial-'+[Guid]::NewGuid().ToString('D')+'.tmp')
  $stream=$null
  try {
    $stream=New-Object IO.FileStream($partial,[IO.FileMode]::CreateNew,[IO.FileAccess]::Write,[IO.FileShare]::None)
    $stream.Write($bytes,0,$bytes.Length); $stream.Flush($true); $stream.Dispose(); $stream=$null
    $algorithm=[Security.Cryptography.SHA256]::Create()
    try { $digest=[BitConverter]::ToString($algorithm.ComputeHash($bytes)).Replace('-','').ToLowerInvariant() }
    finally { $algorithm.Dispose() }
    Assert-PlainSafetyDirectory
    # Same-directory atomic publication, no replacement. Failed partials are kept.
    [IO.File]::Move($partial,$destination)
    return [pscustomobject]@{file=$Leaf;sha256=$digest;bytes=$bytes.Length;dataFlushed=$true;atomicallyPublished=$true}
  } finally { if ($stream) { $stream.Dispose() } }
}
function Write-SafetyEvent([string]$AttemptId,[string]$Role,[string]$Kind,$Details) {
  if ($AttemptId -cnotmatch '^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$' -or $Role -cnotmatch '^(all|backend|relay|frontend)$' -or $Kind -cnotmatch '^[a-z][a-z0-9-]{0,60}$') { throw 'SAFETY_EVENT_IDENTITY_INVALID' }
  $script:SafetySequence++
  $sequence=$script:SafetySequence.ToString('D4',[Globalization.CultureInfo]::InvariantCulture)
  $leaf='services-safety-'+$AttemptId+'-'+$sequence+'-'+$Role+'-'+$Kind+'.json'
  return Write-SafetyNew $leaf ([pscustomobject]@{schemaVersion='instance-process-safety-event-v1';attemptId=$AttemptId;sequence=$script:SafetySequence;role=$Role;kind=$Kind;root=$Root;at=[DateTime]::UtcNow.ToString('o');details=$Details})
}
function New-StopAction {
  return [pscustomobject]@{intentSaved=$false;intentRef=$null;terminationAttempted=$false;nativeAccepted=$null;nativeError=$null;dispatchRef=$null;waitResult=$null;exitQuerySucceeded=$null;exitCode=$null;exitConfirmed=$false;resultRef=$null;evidenceProblems=@()}
}
function Save-SafetyFailure([string]$AttemptId,[string]$Kind,$Failure) {
  try { [void](Write-SafetyEvent $AttemptId 'all' $Kind $Failure); return $true }
  catch {
    $writerProblem=Safety-Problem $_.Exception.Message
    try {
      $fallbackRoles=@($Failure.topRoles | ForEach-Object { [pscustomobject]@{role=$_.role;pid=$_.pid;creationFileTimeUtc=$_.creationFileTimeUtc;action=$_.action;actionFacts=$_.actionFacts} })
      [Console]::Error.WriteLine(([pscustomobject]@{schemaVersion='instance-process-safety-save-failure-v1';attemptId=$AttemptId;kind=$Kind;primaryProblem=$Failure.primaryProblem;evidenceSaved=$false;writerProblem=$writerProblem;topRoles=$fallbackRoles;unverifiedNotStopped=$Failure.unverifiedNotStopped;statePublication=$Failure.statePublication;clean=$false;fullProcessTreeCleanupConfirmed=$false} | ConvertTo-Json -Depth 12 -Compress))
    } catch { } # Even stderr failure must not replace the caller's primary error.
    return $false
  }
}
# Mockable narrow OS seams for later offline tests; no bare-PID termination seam.
function Open-OwnedHandle([int]$ProcessId,[bool]$ForStop=$true) {
  Initialize-OwnedNative
  $access=$(if ($ForStop) {0x00101001} else {0x00101000})
  $handle=[ApInstanceOwnedProcess]::OpenProcess($access,$false,$ProcessId)
  if ($handle -eq [IntPtr]::Zero) { throw 'OWNED_HANDLE_UNAVAILABLE' }
  return $handle
}
function Close-OwnedHandle([IntPtr]$Handle) { [void][ApInstanceOwnedProcess]::CloseHandle($Handle) }
function Read-OwnedBirth([IntPtr]$Handle) {
  $c=New-Object ApInstanceOwnedProcess+FT; $e=New-Object ApInstanceOwnedProcess+FT; $k=New-Object ApInstanceOwnedProcess+FT; $u=New-Object ApInstanceOwnedProcess+FT
  if (-not [ApInstanceOwnedProcess]::GetProcessTimes($Handle,[ref]$c,[ref]$e,[ref]$k,[ref]$u)) { throw 'OWNED_BIRTH_UNAVAILABLE' }
  return [ApInstanceOwnedProcess]::Ticks($c).ToString([Globalization.CultureInfo]::InvariantCulture)
}
function Read-OwnedImage([IntPtr]$Handle) {
  $image=New-Object Text.StringBuilder 32768; $size=[uint32]32768
  if (-not [ApInstanceOwnedProcess]::QueryFullProcessImageName($Handle,0,$image,[ref]$size)) { throw 'OWNED_IMAGE_UNAVAILABLE' }
  return $image.ToString()
}
function Test-OwnedAlive([IntPtr]$Handle) {
  $code=[uint32]0
  if (-not [ApInstanceOwnedProcess]::GetExitCodeProcess($Handle,[ref]$code)) { throw 'OWNED_EXIT_UNAVAILABLE' }
  return $code -eq 259
}
function Stop-OwnedHandle([IntPtr]$Handle,$Entry,[string]$AttemptId,[string]$Reason,$Action,[bool]$RequireListener=$true) {
  Assert-OwnedIdentity $Entry $Handle $RequireListener
  $Action.intentRef=Write-SafetyEvent $AttemptId $Entry.role 'stop-intent' ([pscustomobject]@{reason=$Reason;pid=$Entry.pid;port=$Entry.port;entry=$Entry.entry;identity=$Entry.identity;method='TerminateProcess_same_held_handle';childrenIncluded=$false})
  $Action.intentSaved=$true
  # No mutation if the durable intent fails; recheck the SAME object after I/O.
  Assert-OwnedIdentity $Entry $Handle $RequireListener
  $Action.terminationAttempted=$true
  $Action.nativeAccepted=[ApInstanceOwnedProcess]::TerminateProcess($Handle,1)
  if (-not $Action.nativeAccepted) { $Action.nativeError=[Runtime.InteropServices.Marshal]::GetLastWin32Error() }
  try { $Action.dispatchRef=Write-SafetyEvent $AttemptId $Entry.role 'stop-dispatched' $Action }
  catch { $Action.evidenceProblems+=@(Safety-Problem $_.Exception.Message) }
  if (-not $Action.nativeAccepted) { throw 'OWNED_TERMINATION_FAILED' }
  # Evidence I/O failure cannot skip bounded confirmation of an already sent stop.
  $Action.waitResult=[ApInstanceOwnedProcess]::WaitForSingleObject($Handle,20000)
  if ($Action.waitResult -eq 0) {
    $exitCode=[uint32]0
    $Action.exitQuerySucceeded=[ApInstanceOwnedProcess]::GetExitCodeProcess($Handle,[ref]$exitCode)
    if ($Action.exitQuerySucceeded) { $Action.exitCode=$exitCode; $Action.exitConfirmed=($exitCode -ne 259) }
  }
  try { $Action.resultRef=Write-SafetyEvent $AttemptId $Entry.role 'stop-result' $Action }
  catch { $Action.evidenceProblems+=@(Safety-Problem $_.Exception.Message) }
  if (-not $Action.exitConfirmed) { throw 'OWNED_EXIT_UNCONFIRMED' }
  if ($Action.evidenceProblems.Count -ne 0) { throw 'STOP_ACTION_EVIDENCE_INCOMPLETE' }
}
function Read-CimBirth($Info) {
  if (-not $Info.CreationDate) { throw 'CIM_BIRTH_MISSING' }
  $born=$Info.CreationDate
  if ($born -isnot [DateTime]) { $born=[Management.ManagementDateTimeConverter]::ToDateTime([string]$born) }
  return $born.ToUniversalTime().ToFileTimeUtc()
}
function Assert-OwnedPin($Entry) {
  $pin=$Entry.identity
  if (-not $pin -or $pin.spawnAnchored -isnot [bool] -or $pin.spawnAnchored -ne $true -or
      ($pin.pid -isnot [int] -and $pin.pid -isnot [long]) -or $pin.pid -le 0 -or $pin.pid -gt [int]::MaxValue -or [int]$pin.pid -ne [int]$Entry.pid -or
      $pin.creationFileTimeUtc -isnot [string] -or $pin.creationFileTimeUtc -cnotmatch '^[1-9][0-9]{15,18}$' -or
      $pin.commandLineSha256 -isnot [string] -or $pin.commandLineSha256 -cnotmatch '^[a-f0-9]{64}$' -or
      $pin.executablePath -isnot [string] -or -not [IO.Path]::IsPathRooted($pin.executablePath)) { throw 'ROLE_BIRTH_PIN_MISSING_OR_INVALID' }
}
function Assert-OwnedIdentity($Entry,[IntPtr]$Handle,[bool]$RequireListener=$true) {
  Assert-OwnedPin $Entry
  $pin=$Entry.identity
  if ((Read-OwnedBirth $Handle) -cne $pin.creationFileTimeUtc -or -not (Test-OwnedAlive $Handle)) { throw 'ROLE_NATIVE_BIRTH_CHANGED' }
  $info=Get-ProcessInfo ([int]$Entry.pid)
  if (-not $info -or $info.Name -ine 'node.exe' -or -not (Same-OwnedPath $info.ExecutablePath $pin.executablePath) -or
      -not (Same-OwnedPath (Read-OwnedImage $Handle) $pin.executablePath) -or (Command-Sha $info.CommandLine) -cne $pin.commandLineSha256 -or
      -not (Test-Contains $info.CommandLine $Root) -or -not (Test-Contains $info.CommandLine $Entry.entry)) { throw 'ROLE_COMMAND_OR_EXECUTABLE_CHANGED' }
  $difference=[int64]$pin.creationFileTimeUtc-(Read-CimBirth $info)
  if ($difference -lt 0 -or $difference -gt 9) { throw 'ROLE_CIM_NATIVE_BIRTH_DISAGREEMENT' }
  if ($RequireListener) {
    $ownership=Test-RoleOwnership $Entry ([int]$Entry.pid)
    if (-not ($ownership.commandLineHasRoot -and $ownership.commandLineHasEntry -and $ownership.isPortListener)) { throw 'ROLE_ROOT_ENTRY_LISTENER_REFUSED' }
  }
  if ((Read-OwnedBirth $Handle) -cne $pin.creationFileTimeUtc) { throw 'ROLE_BIRTH_CHANGED_AFTER_RECHECK' }
}
function New-SpawnIdentity($Role,$Child,[string]$Executable,[IntPtr]$Handle) {
  $birth=$Child.StartTime.ToUniversalTime().ToFileTimeUtc().ToString([Globalization.CultureInfo]::InvariantCulture)
  if ((Read-OwnedBirth $Handle) -cne $birth -or -not (Test-OwnedAlive $Handle)) { throw 'SPAWN_NATIVE_BIRTH_CHANGED' }
  $info=Get-ProcessInfo ([int]$Child.Id)
  if (-not $info -or $info.Name -ine 'node.exe' -or -not (Same-OwnedPath $info.ExecutablePath $Executable) -or
      -not (Same-OwnedPath (Read-OwnedImage $Handle) $Executable) -or -not (Test-Contains $info.CommandLine $Root) -or -not (Test-Contains $info.CommandLine $Role.entry)) { throw 'SPAWN_IDENTITY_UNVERIFIED' }
  $difference=[int64]$birth-(Read-CimBirth $info)
  if ($difference -lt 0 -or $difference -gt 9) { throw 'SPAWN_CIM_NATIVE_BIRTH_DISAGREEMENT' }
  if ((Read-OwnedBirth $Handle) -cne $birth -or -not (Test-OwnedAlive $Handle)) { throw 'SPAWN_CHANGED_AFTER_CIM' }
  return [pscustomobject]@{pid=[int]$Child.Id;creationFileTimeUtc=$birth;executablePath=$info.ExecutablePath;commandLineSha256=(Command-Sha $info.CommandLine);spawnAnchored=$true}
}
function Get-ChildObservations($Entries) {
  # A PPID match is only a candidate observation. Not ancestry or permission to stop.
  $rows=@(Get-CimInstance Win32_Process -ErrorAction Stop); $result=@()
  foreach ($entry in $Entries) {
    foreach ($row in @($rows | Where-Object {$_.ParentProcessId -eq $entry.pid -and $_.ProcessId -ne $entry.pid})) {
      $birth=$null; $classification='unverified_parent_pid_only'; $handle=$null
      try {
        $handle=Open-OwnedHandle ([int]$row.ProcessId) $false; $birth=Read-OwnedBirth $handle
        $again=Get-ProcessInfo ([int]$row.ProcessId)
        $difference=[int64]$birth-(Read-CimBirth $again)
        if (-not $again -or $again.ParentProcessId -ne $entry.pid -or $again.Name -cne $row.Name -or $difference -lt 0 -or $difference -gt 9) { throw 'CHILD_OBSERVATION_CHANGED' }
        if ([int64]$birth -lt [int64]$entry.identity.creationFileTimeUtc) { $classification='older_than_current_parent_not_owned' }
        else { $classification='birth_after_parent_but_no_safe_class_proof' }
      } catch { $classification='unverified_observation' }
      finally { if ($null -ne $handle) { Close-OwnedHandle $handle } }
      # No command line/private contents. Even conhost remains observational: no
      # complete console-membership proof exists here, so killing it is NOT allowed.
      $result+=[pscustomobject]@{role=$entry.role;pid=[int]$row.ProcessId;parentPid=[int]$row.ParentProcessId;name=$row.Name;creationFileTimeUtc=$birth;classification=$classification;terminationPermitted=$false}
    }
  }
  return ,$result
}
function Test-ObservationStillLive($Observation) {
  $handle=$null
  try {
    $info=Get-ProcessInfo ([int]$Observation.pid)
    if (-not $info) { return $false }
    if (-not $Observation.creationFileTimeUtc) { return $true }
    $handle=Open-OwnedHandle ([int]$Observation.pid) $false
    return (Read-OwnedBirth $handle) -ceq $Observation.creationFileTimeUtc -and (Test-OwnedAlive $handle)
  } catch { return $true } # Unavailable is unknown, never reported as a proven exit.
  finally { if ($null -ne $handle) { Close-OwnedHandle $handle } }
}
Add-Type -AssemblyName System.Net.Http
function Invoke-LocalJson([int]$Port, [string]$PathPart) {
  $handler = New-Object System.Net.Http.HttpClientHandler
  $handler.UseProxy = $false
  $client = New-Object System.Net.Http.HttpClient($handler)
  $client.Timeout = [TimeSpan]::FromSeconds(5)
  try {
    $response = $client.GetAsync('http://127.0.0.1:' + $Port + $PathPart).GetAwaiter().GetResult()
    $body = $response.Content.ReadAsStringAsync().GetAwaiter().GetResult()
    $parsed = $null
    try { $parsed = $body | ConvertFrom-Json } catch { $parsed = $null }
    return [pscustomobject]@{ status = [int]$response.StatusCode; json = $parsed }
  } catch {
    return [pscustomobject]@{ status = 0; json = $null; error = $_.Exception.Message }
  } finally { $client.Dispose() }
}
function Resolve-Node {
  if ($NodePath) { return [IO.Path]::GetFullPath($NodePath) }
  return (Get-Command node.exe).Source
}
function Test-RoleOwnership($Role, [int]$ProcessId) {
  $info = Get-ProcessInfo $ProcessId
  $listener = Get-Listener $Role.port
  $owners = @($listener | ForEach-Object { [int]$_.OwningProcess } | Select-Object -Unique)
  return [pscustomobject]@{
    role = $Role.role; pid = $ProcessId; port = $Role.port; alive = [bool]$info
    commandLine = $(if ($info) { $info.CommandLine } else { $null })
    commandLineHasRoot = [bool]($info -and (Test-Contains $info.CommandLine $Root))
    commandLineHasEntry = [bool]($info -and (Test-Contains $info.CommandLine $Role.entry))
    listenerPids = $owners
    isPortListener = ($owners.Count -eq 1 -and $owners[0] -eq $ProcessId)
  }
}

function Invoke-Status {
  $rt = Get-InstancePorts
  $state = $null
  if (Test-Path -LiteralPath $StateFile -PathType Leaf) { $state = Read-Utf8Json $StateFile }
  $roles = @()
  foreach ($role in (Get-Roles $rt)) {
    $recordedPid = $null
    if ($state) { $recordedPid = $state.pids.($role.role) }
    $listenerPids = @(Get-Listener $role.port | ForEach-Object { [int]$_.OwningProcess } | Select-Object -Unique)
    $health = Invoke-LocalJson $role.port $role.health
    $ownership = $null
    if ($recordedPid) { $ownership = Test-RoleOwnership $role ([int]$recordedPid) }
    $summary = $null
    if ($health.json) {
      if ($role.role -eq 'relay') { $summary = [pscustomobject]@{ mode = $health.json.mode; model = $health.json.model; pending = @($health.json.pending).Count; orphaned = @($health.json.orphaned).Count; runtimeRoot = $health.json.runtimeRoot } }
      else { $summary = [pscustomobject]@{ status = $health.json.status; projectRoot = $health.json.projectRoot; fingerprint = $health.json.releaseContract.fingerprint; pid = $health.json.pid } }
    }
    $roles += [pscustomobject]@{ role = $role.role; port = $role.port; recordedPid = $recordedPid; listenerPids = $listenerPids; ownership = $ownership; healthStatus = $health.status; health = $summary }
  }
  $leftovers = @(Get-InstanceNodeProcesses | ForEach-Object { [pscustomobject]@{ pid = $_.ProcessId; commandLine = $_.CommandLine } })
  return [pscustomobject]@{ at = [DateTime]::UtcNow.ToString('o'); root = $Root; ports = $rt; stateFile = $(if ($state) { $StateFile } else { $null }); roles = $roles; instanceNodeProcesses = $leftovers }
}

function Stop-Owned($Entries, [string]$Reason) {
  # All top identities must validate before any termination. No descendant is stopped.
  $verified=@(); $handles=@{}; $children=@(); $attemptId=[Guid]::NewGuid().ToString('D')
  try {
    foreach ($entry in $Entries) {
      Assert-OwnedPin $entry
      $info=Get-ProcessInfo ([int]$entry.pid)
      if (-not $info) {
        $verified+=[pscustomobject]@{role=$entry.role;pid=$entry.pid;port=$entry.port;action='already_exited';stopped=$false}
        continue
      }
      $handle=Open-OwnedHandle ([int]$entry.pid)
      $handles[$entry.role]=$handle
      Assert-OwnedIdentity $entry $handle
      $verified+=[pscustomobject]@{role=$entry.role;pid=$entry.pid;port=$entry.port;action='stop';stopped=$false;creationFileTimeUtc=$entry.identity.creationFileTimeUtc;actionFacts=(New-StopAction)}
    }
    $active=@($Entries | Where-Object {$handles.ContainsKey($_.role)})
    $children=Get-ChildObservations $active
    # Recheck every same held parent after the observational CIM scan.
    foreach ($entry in $active) { Assert-OwnedIdentity $entry $handles[$entry.role] }
    $preflightRef=Write-SafetyEvent $attemptId 'all' 'stop-preflight' ([pscustomobject]@{reason=$Reason;topRoles=$verified;identities=@($Entries | ForEach-Object {[pscustomobject]@{role=$_.role;pid=$_.pid;entry=$_.entry;port=$_.port;identity=$_.identity}});childObservations=$children;childrenIncludedInStop=$false})
    foreach ($entry in $active) {
      Assert-OwnedIdentity $entry $handles[$entry.role]
      $row=@($verified | Where-Object {$_.role -eq $entry.role})[0]
      Stop-OwnedHandle $handles[$entry.role] $entry $attemptId $Reason $row.actionFacts
      $row.stopped=$row.actionFacts.exitConfirmed
    }
    foreach ($child in $children) {
      $child | Add-Member -NotePropertyName stillLiveOrUnknown -NotePropertyValue (Test-ObservationStillLive $child)
    }
    return [pscustomobject]@{attemptId=$attemptId;preflightRef=$preflightRef;topRoles=$verified;childObservations=$children;descendantsStopped=0;fullProcessTreeCleanupConfirmed=$false}
  } catch {
    $primary=$_
    foreach ($row in $verified) { if ($row.actionFacts) { $row.stopped=$row.actionFacts.exitConfirmed } }
    [void](Save-SafetyFailure $attemptId 'stop-refused' ([pscustomobject]@{
      primaryProblem=(Safety-Problem $primary.Exception.Message);reason=$Reason;topRoles=$verified
      childObservations=$children;unverifiedNotStopped=@();clean=$false;descendantsStopped=0;fullProcessTreeCleanupConfirmed=$false
    }))
    throw $primary
  } finally {
    foreach ($handle in $handles.Values) { Close-OwnedHandle $handle }
  }
}
function Invoke-Stop {
  $rt = Get-InstancePorts
  if (-not (Test-Path -LiteralPath $StateFile -PathType Leaf)) { throw ('No started-processes record at ' + $StateFile + '; nothing is stopped without a record.') }
  $state = Read-Utf8Json $StateFile
  if ([IO.Path]::GetFullPath($state.root).TrimEnd('\') -ne $Root) { throw 'The state file belongs to another instance root.' }
  if ($state.processIdentitySchema -cne 'instance-process-identity-v1') { throw 'BIRTHLESS_SERVICE_RECORD_REFUSED' }
  $entries = @()
  foreach ($role in (Get-Roles $rt)) {
    $recorded = $state.pids.($role.role)
    $identity = $state.processIdentities.($role.role)
    if (($recorded -isnot [int] -and $recorded -isnot [long]) -or $recorded -le 0 -or $recorded -gt [int]::MaxValue -or -not $identity -or [int]$identity.pid -ne [int]$recorded) { throw 'SERVICE_ROLE_PIN_INVALID' }
    $entries += [pscustomobject]@{role=$role.role;pid=[int]$recorded;port=$role.port;entry=$role.entry;identity=$identity}
  }
  if (@($entries.pid | Select-Object -Unique).Count -ne 3) { throw 'SERVICE_ROLE_PIDS_NOT_UNIQUE' }
  # Stop the frontend first (it proxies to the backend), then relay, then backend.
  $ordered = @($entries | Where-Object { $_.role -eq 'frontend' }) + @($entries | Where-Object { $_.role -eq 'relay' }) + @($entries | Where-Object { $_.role -eq 'backend' })
  $stopped = Stop-Owned $ordered 'stop'
  $deadline = [DateTime]::UtcNow.AddSeconds(30)
  do {
    $busy = @(@($rt.frontendPort, $rt.backendPort, $rt.relayPort) | Where-Object { (Get-Listener $_).Count -gt 0 })
    if ($busy.Count -eq 0) { break }
    Start-Sleep -Milliseconds 300
  } while ([DateTime]::UtcNow -lt $deadline)
  $leftovers = @(Get-InstanceNodeProcesses | ForEach-Object { [pscustomobject]@{ pid = $_.ProcessId; commandLine = $_.CommandLine } })
  $stamp = [DateTime]::UtcNow.ToString('yyyyMMddTHHmmssfffffffZ').ToLowerInvariant()+'-'+$stopped.attemptId
  $uncleared=@($stopped.childObservations | Where-Object {$_.stillLiveOrUnknown -and $_.classification -ne 'older_than_current_parent_not_owned'})
  $report = [pscustomobject]@{
    stoppedAt=[DateTime]::UtcNow.ToString('o');root=$Root;ports=$rt;stopped=$stopped.topRoles
    childObservations=$stopped.childObservations;unclearedOrUnknownChildren=$uncleared;descendantsStopped=0
    portsStillListening=$busy;instanceNodeProcessesAfter=$leftovers
    rootReferenceNodeCandidatesAfter=@($leftovers | ForEach-Object { [pscustomobject]@{pid=$_.pid;commandLine=$_.commandLine;classification='root_substring_observation_not_ownership';terminationPermitted=$false} })
    instanceNodeProcessesAfterNotice='Command-line root substring observations only; not ownership, an instance-worker classification, or permission to terminate.'
    topRolesExitConfirmed=($stopped.topRoles.Count -eq 3 -and @($stopped.topRoles | Where-Object {-not $_.actionFacts -or $_.actionFacts.exitConfirmed -ne $true}).Count -eq 0)
    portsClear=($busy.Count -eq 0)
    clean=($busy.Count -eq 0 -and $leftovers.Count -eq 0 -and $uncleared.Count -eq 0)
    cleanScope='top_roles_ports_and_observed_candidates_only';fullProcessTreeCleanupConfirmed=$false
  }
  [void](Write-SafetyNew ('services-stopped-' + $stamp + '.json') $report)
  Move-Item -LiteralPath $StateFile -Destination (Join-Path $StateDirectory ('started-processes-' + $stamp + '.stopped.json'))
  return $report
}

function Wait-Health($Role, [int]$ProcessId, [string]$ExpectedFingerprint) {
  $deadline = [DateTime]::UtcNow.AddSeconds($TimeoutSeconds)
  do {
    if (-not (Get-Process -Id $ProcessId -ErrorAction SilentlyContinue)) { throw ($Role.role + ' (PID ' + $ProcessId + ') exited before becoming ready; see its log.') }
    $health = Invoke-LocalJson $Role.port $Role.health
    if ($health.status -eq 200 -and $health.json) {
      if ($Role.role -eq 'relay') { return $health.json }
      $rootOk = ([IO.Path]::GetFullPath([string]$health.json.projectRoot).TrimEnd('\') -eq $Root)
      if (-not $rootOk) { throw ($Role.role + ' on port ' + $Role.port + ' reports another project root: ' + $health.json.projectRoot) }
      if ($Role.role -eq 'backend' -and [int]$health.json.pid -ne $ProcessId) { throw ('Backend health reports PID ' + $health.json.pid + ', expected ' + $ProcessId + '.') }
      if ($health.json.status -eq 'ready' -and $rootOk -and (-not $ExpectedFingerprint -or $health.json.releaseContract.fingerprint -eq $ExpectedFingerprint)) { return $health.json }
    }
    Start-Sleep -Milliseconds 500
  } while ([DateTime]::UtcNow -lt $deadline)
  throw ($Role.role + ' did not become ready within ' + $TimeoutSeconds + ' s.')
}

function Get-ServiceConfig {
  # Default (M1): codex-live relay, no environment changes.
  $default = [pscustomobject]@{ file = $null; sha256 = $null; environment = [ordered]@{}; relayModel = 'codex-live'; relayName = 'Codex-Live'; relayRuntime = (Join-Path $Root 'app-data\live-api\codex') }
  if (-not $ServiceConfig) { return $default }
  $file = [IO.Path]::GetFullPath($ServiceConfig)
  if (-not (Test-Path -LiteralPath $file -PathType Leaf)) { throw ('Service config not found: ' + $file) }
  $bytes = [IO.File]::ReadAllBytes($file)
  $sha = [BitConverter]::ToString([Security.Cryptography.SHA256]::Create().ComputeHash($bytes)).Replace('-', '').ToLowerInvariant()
  $config = Read-Utf8Json $file
  $environment = [ordered]@{}
  if ($config.environment) {
    foreach ($property in $config.environment.PSObject.Properties) {
      $name = [string]$property.Name
      $value = [string]$property.Value
      if ($name -cnotmatch '^AP_[A-Z0-9_]+$' -or $name -match '^AP_LIVE_RELAY_RETENTION_') { throw ('Service config: environment variable ' + $name + ' is not allowed.') }
      if ($value -match "[`r`n]") { throw ('Service config: the value of ' + $name + ' must be one line.') }
      $environment[$name] = $value
    }
  }
  $model = [string]$config.relay.model
  $name = [string]$config.relay.name
  if ($model -notmatch '^[A-Za-z0-9._/:-]+$') { throw 'Service config: relay.model must be a model id without spaces or quotes.' }
  if ($name -notmatch '^[A-Za-z0-9._-]+$') { throw 'Service config: relay.name must be a word without spaces or quotes.' }
  $runtime = [IO.Path]::GetFullPath([string]$config.relay.runtime).TrimEnd('\')
  if (-not $runtime.StartsWith($Root + '\', [StringComparison]::OrdinalIgnoreCase)) { throw 'Service config: relay.runtime must lie inside the instance root.' }
  return [pscustomobject]@{ file = $file; sha256 = $sha; environment = $environment; relayModel = $model; relayName = $name; relayRuntime = $runtime }
}

function Set-ServiceEnvironment($ServiceConfigValue) {
  # The environment the services inherit (Start-Process passes this process's environment): PORT and
  # NODE_TEST_CONTEXT are removed; unconfigured prepared legacy bindings never come from the ambient
  # process. With a service config retention variables are removed and configured variables are set.
  foreach ($name in @('PORT', 'NODE_TEST_CONTEXT')) { if (Test-Path ('Env:' + $name)) { Remove-Item ('Env:' + $name) } }
  $removed = @()
  foreach ($name in @('AP_LW_LEGACY_ROOTS', 'AP_LW_LEGACY_INDEX_SHA256')) {
    if (-not $ServiceConfigValue.environment.Contains($name) -and (Test-Path ('Env:' + $name))) {
      Remove-Item ('Env:' + $name); $removed += $name
    }
  }
  if ($ServiceConfigValue.file) {
    # A blind run keeps every relay archive: no retention variable reaches the services.
    foreach ($item in @(Get-ChildItem Env: | Where-Object { $_.Name -match '^AP_LIVE_RELAY_RETENTION_' })) { Remove-Item ('Env:' + $item.Name); $removed += $item.Name }
    foreach ($key in $ServiceConfigValue.environment.Keys) { [Environment]::SetEnvironmentVariable($key, $ServiceConfigValue.environment[$key], 'Process') }
  }
  return ,$removed
}
function Get-RelayArguments($Role, $ServiceConfigValue) {
  return '"' + $Role.entry + '" --port=' + $Role.port + ' --model=' + $ServiceConfigValue.relayModel + ' --name=' + $ServiceConfigValue.relayName + ' "--runtime=' + $ServiceConfigValue.relayRuntime + '"'
}

function Invoke-Config {
  $rt = Get-InstancePorts
  $serviceConfig = Get-ServiceConfig
  $removedEnvironment = Set-ServiceEnvironment $serviceConfig
  $environment = [ordered]@{}
  foreach ($key in $serviceConfig.environment.Keys) { $environment[$key] = [Environment]::GetEnvironmentVariable($key, 'Process') }
  $relayRole = @(Get-Roles $rt | Where-Object { $_.role -eq 'relay' })[0]
  $retentionLeft = @(Get-ChildItem Env: | Where-Object { $_.Name -match '^AP_LIVE_RELAY_RETENTION_' } | ForEach-Object { $_.Name })
  return [pscustomobject]@{
    action = 'config'; startsNothing = $true; root = $Root; ports = $rt
    serviceConfig = [pscustomobject]@{ file = $serviceConfig.file; sha256 = $serviceConfig.sha256; relayModel = $serviceConfig.relayModel; relayName = $serviceConfig.relayName; relayRuntime = $serviceConfig.relayRuntime }
    environment = [pscustomobject]$environment; removedEnvironment = $removedEnvironment; retentionVariablesLeft = $retentionLeft
    portVariableLeft = (Test-Path 'Env:PORT'); relayArguments = (Get-RelayArguments $relayRole $serviceConfig)
  }
}

function Invoke-Start {
  $rt = Get-InstancePorts
  $serviceConfig = Get-ServiceConfig
  Assert-PlainSafetyDirectory $false
  New-Item -ItemType Directory -Force -Path $StateDirectory | Out-Null
  Assert-PlainSafetyDirectory
  if (Test-Path -LiteralPath $StateFile -PathType Leaf) { throw ('A started-processes record already exists at ' + $StateFile + '; run stop (or status) first.') }
  $roles = Get-Roles $rt
  foreach ($role in $roles) {
    if ((Get-Listener $role.port).Count -gt 0) { throw ('Port ' + $role.port + ' is already listening; nothing was started.') }
    if (-not (Test-Path -LiteralPath $role.entry -PathType Leaf)) { throw ('Missing entry point ' + $role.entry + '; build the instance first.') }
  }
  $existing = Get-InstanceNodeProcesses
  if ($existing.Count -gt 0) { throw ('Node processes of this instance are already running (PIDs ' + (($existing | ForEach-Object { $_.ProcessId }) -join ',') + '); nothing was started.') }
  $removedEnvironment = Set-ServiceEnvironment $serviceConfig
  $node = Resolve-Node
  $contractTool = Join-Path $Root 'tools\release-contract.mjs'
  $previousPreference = $ErrorActionPreference
  $ErrorActionPreference = 'Continue'
  try {
    $checkOutput = & $node $contractTool --check-build --root $Root 2>&1 | ForEach-Object { "$_" }
    $checkCode = $LASTEXITCODE
    $printed = & $node $contractTool --print --root $Root 2>$null
    $printCode = $LASTEXITCODE
  } finally { $ErrorActionPreference = $previousPreference }
  if ($checkCode -ne 0) { throw ('Built release verification failed: ' + ($checkOutput -join ' ')) }
  if ($printCode -ne 0) { throw 'Could not print the release identity.' }
  $release = ($printed | ConvertFrom-Json).fingerprint
  if ($release -notmatch '^[a-f0-9]{64}$') { throw 'Invalid release identity.' }
  $recordPath = Join-Path $Root '.lightweight-instance\deploy-record.json'
  if (Test-Path -LiteralPath $recordPath -PathType Leaf) {
    $recorded = (Read-Utf8Json $recordPath).release.built.fingerprint
    if ($recorded -and $recorded -ne $release) { throw ('Instance fingerprint ' + $release + ' differs from the deploy record ' + $recorded + '; refusing to start.') }
  }
  # Start-Process with redirection calls CreateProcess(bInheritHandles=TRUE), so every inheritable handle of
  # this PowerShell process (including duplicates of a capturing caller's stdout/stderr pipes) would be
  # inherited by the long-running services and the caller would never see end-of-file. Clearing only the
  # std handles was measured insufficient (M1); clear HANDLE_FLAG_INHERIT on all handles except stdin,
  # which Start-Process passes to the child explicitly.
  Add-Type -Namespace LightweightInstance -Name HandleInheritance -MemberDefinition @'
[DllImport("kernel32.dll", SetLastError = true)] public static extern IntPtr GetStdHandle(int nStdHandle);
[DllImport("kernel32.dll", SetLastError = true)] public static extern bool GetHandleInformation(IntPtr hObject, out uint lpdwFlags);
[DllImport("kernel32.dll", SetLastError = true)] public static extern bool SetHandleInformation(IntPtr hObject, uint dwMask, uint dwFlags);
'@
  $stdinHandle = [LightweightInstance.HandleInheritance]::GetStdHandle(-10).ToInt64()
  $clearedHandles = 0
  for ($value = 4; $value -lt 65536; $value += 4) {
    if ($value -eq $stdinHandle) { continue }
    $flags = [uint32]0
    if ([LightweightInstance.HandleInheritance]::GetHandleInformation([IntPtr]$value, [ref]$flags) -and ($flags -band 1)) {
      if ([LightweightInstance.HandleInheritance]::SetHandleInformation([IntPtr]$value, 1, 0)) { $clearedHandles++ }
    }
  }
  $stamp = [DateTime]::UtcNow.ToString('yyyyMMddTHHmmssZ')
  $started = [ordered]@{}
  $identities = [ordered]@{}
  $identityEvidence = [ordered]@{}
  $healthResults = [ordered]@{}
  $startupHandles=@{}; $spawnedProcesses=@{}
  $attemptId=[Guid]::NewGuid().ToString('D'); $statePublication='not_attempted'; $stateRef=$null
  try {
    Assert-PlainSafetyDirectory
    Initialize-OwnedNative
    [void](Write-SafetyEvent $attemptId 'all' 'start-intent' ([pscustomobject]@{release=$release;ports=$rt;roles=@($roles | ForEach-Object {[pscustomobject]@{role=$_.role;entry=$_.entry;port=$_.port}});serviceConfigSha256=$serviceConfig.sha256;researchActionSent=$false}))
    foreach ($role in $roles) {
      switch ($role.role) {
        'backend'  { $cwd = Join-Path $Root 'server'; $arguments = '"' + $role.entry + '"' }
        'relay'    { $cwd = $Root; $arguments = Get-RelayArguments $role $serviceConfig }
        'frontend' { $cwd = $Root; $arguments = '"' + $role.entry + '" --root "' + $Root + '" --port ' + $role.port + ' --backend-port ' + $rt.backendPort + ' --expected-release ' + $release }
      }
      $out = Join-Path $StateDirectory ($role.role + '-' + $stamp + '-' + $attemptId + '.stdout.log')
      $err = Join-Path $StateDirectory ($role.role + '-' + $stamp + '-' + $attemptId + '.stderr.log')
      $child = Start-Process -FilePath $node -ArgumentList $arguments -WorkingDirectory $cwd -WindowStyle Hidden -PassThru -RedirectStandardOutput $out -RedirectStandardError $err
      $started[$role.role] = $child.Id
      $spawnedProcesses[$role.role]=$child
      $startupHandles[$role.role]=Open-OwnedHandle ([int]$child.Id)
      $identities[$role.role] = New-SpawnIdentity $role $child $node $startupHandles[$role.role]
      # First I/O after the actual strong pin: exclusive flushed atomic evidence.
      $identityEvidence[$role.role]=Write-SafetyEvent $attemptId $role.role 'spawn-pin' ([pscustomobject]@{pid=[int]$child.Id;entry=$role.entry;port=$role.port;identity=$identities[$role.role];release=$release;healthNotYetProved=$true})
      $expected = $null
      if ($role.role -ne 'relay') { $expected = $release }
      $healthResults[$role.role] = Wait-Health $role $child.Id $expected
      $ownership = Test-RoleOwnership $role $child.Id
      if (-not ($ownership.commandLineHasRoot -and $ownership.commandLineHasEntry -and $ownership.isPortListener)) { throw ($role.role + ' ownership check failed after start.') }
      $readyEntry=[pscustomobject]@{role=$role.role;pid=[int]$child.Id;port=$role.port;entry=$role.entry;identity=$identities[$role.role]}
      Assert-OwnedIdentity $readyEntry $startupHandles[$role.role]
    }
    # Final complete-role check and state publication are INSIDE startup recovery.
    foreach ($role in $roles) {
      $readyEntry=[pscustomobject]@{role=$role.role;pid=[int]$started[$role.role];port=$role.port;entry=$role.entry;identity=$identities[$role.role]}
      Assert-OwnedIdentity $readyEntry $startupHandles[$role.role]
    }
    $state = [pscustomobject]@{
      startedAt = [DateTime]::UtcNow.ToString('o'); root = $Root; node = $node; release = $release; ports = $rt
      pids = [pscustomobject]@{ backend = $started['backend']; relay = $started['relay']; frontend = $started['frontend'] }
      processIdentitySchema = 'instance-process-identity-v1'; processIdentities = [pscustomobject]$identities
      processIdentityAttemptId=$attemptId; processIdentityEvidence=[pscustomobject]$identityEvidence
      logs = $StateDirectory; logStamp = $stamp
      health = [pscustomobject]@{
        backend = [pscustomobject]@{ status = $healthResults['backend'].status; projectRoot = $healthResults['backend'].projectRoot; pid = $healthResults['backend'].pid; fingerprint = $healthResults['backend'].releaseContract.fingerprint }
        frontend = [pscustomobject]@{ status = $healthResults['frontend'].status; projectRoot = $healthResults['frontend'].projectRoot; fingerprint = $healthResults['frontend'].releaseContract.fingerprint }
        relay = [pscustomobject]@{ mode = $healthResults['relay'].mode; model = $healthResults['relay'].model; pending = @($healthResults['relay'].pending).Count; orphaned = @($healthResults['relay'].orphaned).Count; runtimeRoot = $healthResults['relay'].runtimeRoot }
      }
      inheritableHandlesCleared = $clearedHandles
      serviceConfig = [pscustomobject]@{ file = $serviceConfig.file; sha256 = $serviceConfig.sha256; environment = [pscustomobject]$serviceConfig.environment; removedEnvironment = $removedEnvironment
        relayModel = $serviceConfig.relayModel; relayName = $serviceConfig.relayName; relayRuntime = $serviceConfig.relayRuntime }
      researchActionSent = $false
    }
    $statePublication='unknown_or_partial'
    $stateRef=Write-SafetyNew 'started-processes.json' $state
    $statePublication='published'
    [void](Write-SafetyEvent $attemptId 'all' 'start-complete' ([pscustomobject]@{stateRef=$stateRef;identityEvidence=[pscustomobject]$identityEvidence;release=$release;researchActionSent=$false}))
    return $state
  } catch {
    $primary=$_
    $cleanup=@();$unverified=@();$cleanupStopBlocked=$false
    foreach ($role in @($roles | Where-Object {$started.Contains($_.role)})) {
      $procId=[int]$started[$role.role];$action=New-StopAction;$stopEntered=$false
      try {
        if ($cleanupStopBlocked) { throw 'EARLIER_CLEANUP_STOP_INCOMPLETE' }
        if (-not $identities.Contains($role.role) -or -not $startupHandles.ContainsKey($role.role)) { throw 'SPAWN_PIN_OR_HELD_HANDLE_NOT_CAPTURED' }
        $handle=$startupHandles[$role.role]
        if ((Read-OwnedBirth $handle) -cne $identities[$role.role].creationFileTimeUtc) { throw 'SPAWN_NATIVE_BIRTH_CHANGED' }
        if (-not (Test-OwnedAlive $handle)) { $cleanup+=[pscustomobject]@{role=$role.role;pid=$procId;creationFileTimeUtc=$identities[$role.role].creationFileTimeUtc;action='already_exited_same_held_handle';actionFacts=$action};continue }
        $entry=[pscustomobject]@{role=$role.role;pid=$procId;port=$role.port;entry=$role.entry;identity=$identities[$role.role]}
        # Cleanup uses the ORIGINAL still-held spawn handle and complete strong pin.
        # Only listener may be absent for a failed start; all other proof remains.
        Assert-OwnedIdentity $entry $handle $false
        $stopEntered=$true
        Stop-OwnedHandle $handle $entry $attemptId 'failed-start-cleanup' $action $false
        $cleanup+=[pscustomobject]@{role=$role.role;pid=$procId;creationFileTimeUtc=$entry.identity.creationFileTimeUtc;action='stopped_same_held_handle';actionFacts=$action}
      } catch {
        $cleanupProblem=Safety-Problem $_.Exception.Message
        if ($stopEntered) { $cleanupStopBlocked=$true }
        if ($action.exitConfirmed) {
          $cleanup+=[pscustomobject]@{role=$role.role;pid=$procId;creationFileTimeUtc=$identities[$role.role].creationFileTimeUtc;action='exit_confirmed_evidence_incomplete';primaryProblem=$cleanupProblem;stopped=$true;actionFacts=$action}
        } else {
          $unverified+=[pscustomobject]@{role=$role.role;pid=$procId;creationFileTimeUtc=$(if ($identities.Contains($role.role)) {$identities[$role.role].creationFileTimeUtc} else {$null});primaryProblem=$cleanupProblem;stopped=$false;actionFacts=$action}
        }
      }
    }
    [void](Save-SafetyFailure $attemptId 'start-failed' ([pscustomobject]@{
      primaryProblem=(Safety-Problem $primary.Exception.Message);topRoles=$cleanup;unverifiedNotStopped=$unverified
      actualSpawnPins=[pscustomobject]$identities;identityEvidence=[pscustomobject]$identityEvidence;statePublication=$statePublication;stateRef=$stateRef
      clean=$false;descendantsStopped=0;fullProcessTreeCleanupConfirmed=$false
    }))
    throw $primary
  } finally {
    foreach ($handle in $startupHandles.Values) { Close-OwnedHandle $handle }
    foreach ($owned in $spawnedProcesses.Values) { $owned.Dispose() }
  }
}

switch ($Action) {
  'start'  { $result = Invoke-Start }
  'stop'   { $result = Invoke-Stop }
  'status' { $result = Invoke-Status }
  'config' { $result = Invoke-Config }
}
$result | ConvertTo-Json -Depth 8
