// Mechanical ownership/lifecycle guard, not a provider caller or security sandbox.
// Process inventories contain only PID, parent PID and creation time: never command
// lines, environment variables, account metadata or another process's output.
import { spawn } from "node:child_process";
import { promises as fs } from "node:fs";
import { createHash } from "node:crypto";

const positivePid = value => Number.isSafeInteger(value) && value > 0;
const identityKey = value => `${value.pid}:${value.creationTime}`;
const validIdentity = value => Boolean(value && positivePid(value.pid) && Number.isSafeInteger(value.parentPid)
  && value.parentPid >= 0 && typeof value.creationTime === "string" && /^\d+$/.test(value.creationTime));
const sameIdentity = (a, b) => validIdentity(a) && validIdentity(b)
  && identityKey(a) === identityKey(b) && a.parentPid === b.parentPid;
const INVENTORY_SCHEMA = "lightweight-codex-inventory-verification-v1";
const WINDOWS_INVENTORY_SCHEMA = "lightweight-codex-inventory-verification-v2";
const WINDOWS_PERIODIC_POLICY = "windows-default-full-helper-window-v2";
const WINDOWS_PERIODIC_SKIP_REASON = "native_remaining_below_full_helper_window";
const INVENTORY_FAILURE_LIMIT = 3, INVENTORY_EVENT_LIMIT = 4;
const DEFAULT_HELPER_TIMEOUT_MS = 10_000, MAX_HELPER_TIMEOUT_MS = 10_000;
const HELPER_SKIP_COUNT_LIMIT = 1000;
const closeReserveOf = budget => Math.min(1000, Math.max(1, Math.floor(budget / 5)));
const INVENTORY_RETRY_REASONS = new Set(["process_helper_timeout", "process_helper_start_failed", "process_helper_failed"]);
const inventoryReason = error => ["process_helper_timeout", "process_helper_start_failed", "process_helper_failed",
  "process_helper_output_limit", "process_helper_unreadable", "process_helper_close_unconfirmed", "process_inventory_platform_unsupported", "process_inventory_unreadable"]
  .includes(error?.message) ? error.message : "process_inventory_unknown";

/** Optional additive evidence: old clean receipts remain valid. A transient sample
 * is not erased: only a new same-live-root observation can resolve it, and a NEW
 * post-close inventory must separately establish terminal cleanup. No provider retry. */
export function inventoryVerificationFindings(value, completion) {
  const outerPolicy = completion?.inventoryPeriodicPolicy;
  if (value === undefined) return outerPolicy === undefined ? [] : ["completion_inventory_budget_invalid"];
  const windowsPolicy = value?.schemaVersion === WINDOWS_INVENTORY_SCHEMA;
  const markedPolicy = windowsPolicy || value?.periodicPolicy !== undefined || outerPolicy !== undefined;
  if (markedPolicy && !(windowsPolicy && value?.periodicPolicy === WINDOWS_PERIODIC_POLICY && outerPolicy === WINDOWS_PERIODIC_POLICY))
    return ["completion_inventory_budget_invalid"];
  const number = v => Number.isSafeInteger(v) && v >= 0;
  const time = v => number(v) && v <= completion.elapsedMs;
  const events = value?.events;
  const base = (value?.schemaVersion === INVENTORY_SCHEMA || windowsPolicy) && value.failureLimit === INVENTORY_FAILURE_LIMIT
    && number(value.attempts) && number(value.failures) && value.failures <= INVENTORY_FAILURE_LIMIT
    && value.eventsTruncated === false && Array.isArray(events) && events.length === value.failures
    && events.every(event => event !== null && typeof event === "object" && !Array.isArray(event))
    && events.length <= INVENTORY_EVENT_LIMIT && new Set(events.map(e => e.sequence)).size === events.length
    && time(value.closeElapsedMs) && value.finalScan?.phase === "cleanup"
    && number(value.finalScan.sequence) && value.finalScan.sequence > 0 && value.finalScan.sequence === value.attempts
    && value.finalScan.closedAtStart === true
    && time(value.finalScan.startedElapsedMs) && time(value.finalScan.finishedElapsedMs)
    && value.finalScan.startedElapsedMs >= value.closeElapsedMs
    && value.finalScan.finishedElapsedMs >= value.finalScan.startedElapsedMs;
  if (!base) return ["completion_inventory_verification_invalid"];
  // Additive technical budgeting only. Historical receipts without these fields
  // keep their original rules; a new receipt must bind every retained query to
  // its original Native/cleanup deadline, not merely advertise a larger limit.
  const hasBudget = markedPolicy || value.helperTimeoutMs !== undefined || completion.inventoryHelperTimeoutMs !== undefined
    || value.finalScan.queryBudgetMs !== undefined || events.some(event => event.queryBudgetMs !== undefined);
  if (hasBudget) {
    const helper = value.helperTimeoutMs, cleanup = value.cleanupDeadlineElapsedMs;
    const realTime = value => Number.isFinite(value) && value >= 0;
    const budget = (query, deadline, success = false) => query && number(query.queryBudgetMs) && query.queryBudgetMs > 0 && query.queryBudgetMs <= helper
      && realTime(query.queryStartedElapsedMs) && realTime(query.queryDeadlineElapsedMs) && realTime(query.finishedMonotonicElapsedMs)
      && query.startedElapsedMs === Math.floor(query.queryStartedElapsedMs) && query.finishedElapsedMs === Math.floor(query.finishedMonotonicElapsedMs)
      && query.queryDeadlineElapsedMs === query.queryStartedElapsedMs + query.queryBudgetMs
      && query.finishedMonotonicElapsedMs >= query.queryStartedElapsedMs && query.finishedMonotonicElapsedMs <= deadline
      && (!success || query.finishedMonotonicElapsedMs <= query.queryDeadlineElapsedMs)
      && query.budgetDeadlineElapsedMs === deadline && query.queryDeadlineElapsedMs <= deadline;
    const skipped = value.latePeriodicSkips;
    if (!(Number.isSafeInteger(helper) && helper > 0 && helper <= MAX_HELPER_TIMEOUT_MS && completion.inventoryHelperTimeoutMs === helper
      && number(cleanup) && cleanup >= value.closeElapsedMs && cleanup <= completion.timeoutMs + completion.cleanupGraceMs
      && value.periodicMinimumRemainingMs === (windowsPolicy ? helper : closeReserveOf(helper))
      && skipped && number(skipped.count) && skipped.count <= HELPER_SKIP_COUNT_LIMIT && skipped.limit === HELPER_SKIP_COUNT_LIMIT
      && typeof skipped.truncated === "boolean" && skipped.reason === (windowsPolicy ? WINDOWS_PERIODIC_SKIP_REASON : "native_remaining_below_helper_close_reserve")
      && skipped.successfulInventoryOrRecovery === false
      && budget(value.finalScan, cleanup, true)
      && events.every(event => budget(event, event.phase === "cleanup" ? cleanup : completion.timeoutMs)
        && (!windowsPolicy || event.phase !== "periodic" || event.queryBudgetMs === helper)
        && (!event.recoveredBy || budget(event.recoveredBy, completion.timeoutMs, true)
          && (!windowsPolicy || event.recoveredBy.queryBudgetMs === helper))))) return ["completion_inventory_budget_invalid"];
  }
  const ok = events.every(event => {
    const resolution = event.recoveredBy;
    return number(event.sequence) && event.sequence > 0 && event.sequence < value.finalScan.sequence
      && ["initial", "periodic"].includes(event.phase) && INVENTORY_RETRY_REASONS.has(event.reason)
      && event.liveAtStart === true && event.liveAtFinish === true && event.recoverable === true
      && time(event.startedElapsedMs) && time(event.finishedElapsedMs) && event.finishedElapsedMs >= event.startedElapsedMs
      && resolution && number(resolution.sequence) && resolution.sequence > event.sequence
      && resolution.sequence < value.finalScan.sequence && time(resolution.startedElapsedMs) && time(resolution.finishedElapsedMs)
      && resolution.startedElapsedMs >= event.finishedElapsedMs && resolution.finishedElapsedMs >= resolution.startedElapsedMs
      && resolution.finishedElapsedMs <= value.closeElapsedMs && resolution.liveAtFinish === true
      && sameIdentity(resolution.rootIdentity, completion.rootIdentity)
      && (event.rootIdentity === null || sameIdentity(event.rootIdentity, resolution.rootIdentity));
  });
  return ok ? [] : ["completion_inventory_recovery_unconfirmed"];
}

/** The formal publisher uses this instead of trusting a summary passed flag.
 * Old qualification receipts intentionally do not satisfy this new contract. */
export function codexCompletionFindings(completion, { launchSha256, claimToken, stdoutBytes, stderrBytes } = {}) {
  const findings = [], add = (ok, code) => { if (!ok) findings.push(code); };
  const empty = value => Array.isArray(value) && value.length === 0;
  add(completion?.schemaVersion === "lightweight-codex-process-v1" && completion.passed === true, "completion_not_bounded_codex_process");
  add(completion?.exitCode === 0 && completion.signal === null && completion.startupError === null && completion.timedOut === false
    && completion.interrupted === null && completion.outputLimitExceeded === false && empty(completion.stopReasons), "completion_not_normal");
  add(completion?.closeConfirmed === true && completion.cleanupConfirmed === true && completion.logsComplete === true
    && empty(completion.cleanupErrors) && empty(completion.remainingOwned) && empty(completion.unverifiedDescendantPids), "completion_cleanup_or_logs_unconfirmed");
  add(validIdentity(completion?.rootIdentity) && completion.rootIdentity.pid === completion.pid, "completion_identity_unwitnessed");
  add(Number.isSafeInteger(completion?.timeoutMs) && completion.timeoutMs > 0 && completion.timeoutMs <= 90 * 60_000
    && Number.isSafeInteger(completion.cleanupGraceMs) && completion.cleanupGraceMs > 0 && completion.cleanupGraceMs <= 15_000
    && Number.isSafeInteger(completion.elapsedMs) && completion.elapsedMs >= 0 && completion.elapsedMs <= completion.timeoutMs + completion.cleanupGraceMs
    && Number.isSafeInteger(completion.maxOutputBytes) && completion.maxOutputBytes > 0 && completion.maxOutputBytes <= 256 * 1024 * 1024, "completion_lifetime_unbounded");
  add(typeof launchSha256 === "string" && /^[0-9a-f]{64}$/.test(launchSha256) && completion?.launchSha256 === launchSha256
    && (claimToken === undefined || completion.claimToken === claimToken), "completion_launch_or_claim_mismatch");
  add(Buffer.isBuffer(stdoutBytes) && Buffer.isBuffer(stderrBytes), "completion_output_unwitnessed");
  if (Buffer.isBuffer(stdoutBytes) && Buffer.isBuffer(stderrBytes)) {
    const digest = bytes => createHash("sha256").update(bytes).digest("hex");
    add(stdoutBytes.length + stderrBytes.length <= completion?.maxOutputBytes
      && completion?.capturedBytes?.stdout === stdoutBytes.length && completion.capturedBytes.stderr === stderrBytes.length
      && completion.observedBytes?.stdout === stdoutBytes.length && completion.observedBytes?.stderr === stderrBytes.length
      && completion.stdoutSha256 === digest(stdoutBytes) && completion.stderrSha256 === digest(stderrBytes)
      && completion.observedSha256?.stdout === digest(stdoutBytes) && completion.observedSha256?.stderr === digest(stderrBytes), "completion_output_changed_or_truncated");
  }
  findings.push(...inventoryVerificationFindings(completion?.inventoryVerification, completion ?? {}));
  return [...new Set(findings)];
}

/** Never attach a reused PID, an older process, or a child of an unwitnessed/dead
 * parent. Unproved descendants are reported for attention, not killed by guess. */
export function ownedProcessTree(root, rows, previouslyOwned = []) {
  const current = new Map(rows.filter(validIdentity).map(row => [row.pid, row]));
  const remembered = new Map([...(root ? [root] : []), ...previouslyOwned].map(row => [row.pid, row]));
  const owned = new Map();
  for (const row of remembered.values()) {
    const live = current.get(row.pid);
    if (live && identityKey(live) === identityKey(row)) owned.set(row.pid, live);
  }
  let grew = true;
  while (grew) {
    grew = false;
    for (const row of current.values()) {
      const parent = owned.get(row.parentPid);
      if (!owned.has(row.pid) && parent && BigInt(row.creationTime) >= BigInt(parent.creationTime)) {
        owned.set(row.pid, row); grew = true;
      }
    }
  }
  const unverified = [...current.values()].filter(row => {
    const parent = remembered.get(row.parentPid), liveParent = current.get(row.parentPid);
    return !owned.has(row.pid) && parent && BigInt(row.creationTime) >= BigInt(parent.creationTime)
      && (!liveParent || (identityKey(liveParent) !== identityKey(parent)
        && BigInt(row.creationTime) < BigInt(liveParent.creationTime)));
  });
  const depth = row => {
    let count = 0, parent = owned.get(row.parentPid);
    while (parent && count < owned.size) { count++; parent = owned.get(parent.parentPid); }
    return count;
  };
  return { owned: [...owned.values()].sort((a, b) => depth(b) - depth(a)), unverified };
}

// Memory-only documented PInvoke: no source compiler, saved assembly or worker.
// Toolhelp captures ALL process metadata, not an already-owned PID list. Its
// executable-name ABI field is never inspected or emitted.
const WINDOWS_NATIVE_TYPES = `
$assembly = [AppDomain]::CurrentDomain.DefineDynamicAssembly([System.Reflection.AssemblyName]::new('ApBoundedProcess'), [System.Reflection.Emit.AssemblyBuilderAccess]::Run)
$module = $assembly.DefineDynamicModule('ApBoundedProcess')
$valueAttributes = [System.Reflection.TypeAttributes]'Public,Sealed,SequentialLayout,UnicodeClass,BeforeFieldInit'
$builder = $module.DefineType('ApProcessFileTime', $valueAttributes, [ValueType])
[void]$builder.DefineField('Low', [uint32], [System.Reflection.FieldAttributes]::Public)
[void]$builder.DefineField('High', [uint32], [System.Reflection.FieldAttributes]::Public)
$fileTimeType = $builder.CreateType()
$builder = $module.DefineType('ApProcessEntry32W', $valueAttributes, [ValueType])
foreach ($field in @('dwSize','cntUsage','th32ProcessID')) { [void]$builder.DefineField($field, [uint32], [System.Reflection.FieldAttributes]::Public) }
[void]$builder.DefineField('th32DefaultHeapID', [UIntPtr], [System.Reflection.FieldAttributes]::Public)
foreach ($field in @('th32ModuleID','cntThreads','th32ParentProcessID')) { [void]$builder.DefineField($field, [uint32], [System.Reflection.FieldAttributes]::Public) }
[void]$builder.DefineField('pcPriClassBase', [int32], [System.Reflection.FieldAttributes]::Public)
[void]$builder.DefineField('dwFlags', [uint32], [System.Reflection.FieldAttributes]::Public)
$nameField = $builder.DefineField('szExeFile', [string], [System.Reflection.FieldAttributes]::Public)
$marshalConstructor = [System.Runtime.InteropServices.MarshalAsAttribute].GetConstructor([type[]]@([System.Runtime.InteropServices.UnmanagedType]))
$nameField.SetCustomAttribute([System.Reflection.Emit.CustomAttributeBuilder]::new($marshalConstructor, [object[]]@([System.Runtime.InteropServices.UnmanagedType]::ByValTStr), [System.Reflection.FieldInfo[]]@([System.Runtime.InteropServices.MarshalAsAttribute].GetField('SizeConst')), [object[]]@(260)))
$entryType = $builder.CreateType()
$nativeBuilder = $module.DefineType('ApOwnedCodexProcess', [System.Reflection.TypeAttributes]'Public,Abstract,Sealed,BeforeFieldInit')
$dllImportConstructor = [System.Runtime.InteropServices.DllImportAttribute].GetConstructor([type[]]@([string]))
$fields = [System.Reflection.FieldInfo[]]@('SetLastError','ExactSpelling','EntryPoint','CallingConvention','CharSet','PreserveSig' | ForEach-Object { [System.Runtime.InteropServices.DllImportAttribute].GetField($_) })
$boolMarshal = [System.Reflection.Emit.CustomAttributeBuilder]::new($marshalConstructor, [object[]]@([System.Runtime.InteropServices.UnmanagedType]::Bool))
function Define-ProcessImport([string]$name, [type]$returnType, [type[]]$parameters, [bool]$lastError = $true) {
  $method = $nativeBuilder.DefineMethod($name, [System.Reflection.MethodAttributes]'Public,Static', [System.Reflection.CallingConventions]::Standard, $returnType, $parameters)
  $values = [object[]]@($lastError,$true,$name,[System.Runtime.InteropServices.CallingConvention]::Winapi,[System.Runtime.InteropServices.CharSet]::Unicode,$true)
  $method.SetCustomAttribute([System.Reflection.Emit.CustomAttributeBuilder]::new($dllImportConstructor, [object[]]@('kernel32.dll'), $fields, $values))
  $method.SetImplementationFlags($method.GetMethodImplementationFlags() -bor [System.Reflection.MethodImplAttributes]::PreserveSig)
  if ($returnType -eq [bool]) { $method.DefineParameter(0, [System.Reflection.ParameterAttributes]::Retval, $null).SetCustomAttribute($boolMarshal) }
  for ($index=0; $index -lt $parameters.Length; $index++) {
    if ($parameters[$index] -eq [bool]) { $method.DefineParameter($index+1, [System.Reflection.ParameterAttributes]::In, $null).SetCustomAttribute($boolMarshal) }
    elseif ($parameters[$index].IsByRef) {
      $direction = if ($name -like 'Process32*') { [System.Reflection.ParameterAttributes]'In,Out' } else { [System.Reflection.ParameterAttributes]::Out }
      [void]$method.DefineParameter($index+1, $direction, $null)
    }
  }
}
$fileTimeRef = $fileTimeType.MakeByRefType(); $entryRef = $entryType.MakeByRefType()
Define-ProcessImport 'CreateToolhelp32Snapshot' ([IntPtr]) ([type[]]@([uint32],[uint32]))
Define-ProcessImport 'Process32FirstW' ([bool]) ([type[]]@([IntPtr],$entryRef))
Define-ProcessImport 'Process32NextW' ([bool]) ([type[]]@([IntPtr],$entryRef))
Define-ProcessImport 'GetSystemTimePreciseAsFileTime' ([void]) ([type[]]@($fileTimeRef)) $false
Define-ProcessImport 'OpenProcess' ([IntPtr]) ([type[]]@([uint32],[bool],[uint32]))
Define-ProcessImport 'GetProcessTimes' ([bool]) ([type[]]@([IntPtr],$fileTimeRef,$fileTimeRef,$fileTimeRef,$fileTimeRef))
Define-ProcessImport 'TerminateProcess' ([bool]) ([type[]]@([IntPtr],[uint32]))
Define-ProcessImport 'CloseHandle' ([bool]) ([type[]]@([IntPtr]))
$nativeType = $nativeBuilder.CreateType()
# Cache last-error inside the SAME managed call as the raw PInvoke. Returning
# to PowerShell and then reading Marshal's thread cache is not equivalent.
$checkedBuilder = $module.DefineType('ApCheckedProcessCall', [System.Reflection.TypeAttributes]'Public,Abstract,Sealed,BeforeFieldInit')
$getErrorMethod = [System.Runtime.InteropServices.Marshal].GetMethod('GetLastWin32Error',[type[]]@())
$emitArgument = [System.Reflection.Emit.ILGenerator].GetMethod('Emit',[type[]]@([System.Reflection.Emit.OpCode],[int16]))
foreach ($raw in $nativeType.GetMethods([System.Reflection.BindingFlags]'Public,Static,DeclaredOnly')) {
  if (-not $raw.GetCustomAttributes([System.Runtime.InteropServices.DllImportAttribute],$false)[0].SetLastError) { continue }
  $parameters = @($raw.GetParameters())
  $parameterTypes = [type[]]@(@($parameters | ForEach-Object { $_.ParameterType }) + @([int32].MakeByRefType()))
  $method = $checkedBuilder.DefineMethod($raw.Name,[System.Reflection.MethodAttributes]'Public,Static',$raw.ReturnType,$parameterTypes)
  for ($index=0; $index -lt $parameters.Length; $index++) { [void]$method.DefineParameter($index+1,$parameters[$index].Attributes,$null) }
  [void]$method.DefineParameter($parameters.Length+1,[System.Reflection.ParameterAttributes]::Out,'nativeError')
  $il = $method.GetILGenerator(); $result = $il.DeclareLocal($raw.ReturnType)
  for ($index=0; $index -lt $parameters.Length; $index++) { [void]$emitArgument.Invoke($il,[object[]]@([System.Reflection.Emit.OpCodes]::Ldarg,[int16]$index)) }
  $il.Emit([System.Reflection.Emit.OpCodes]::Call,$raw)
  $il.Emit([System.Reflection.Emit.OpCodes]::Stloc,$result)
  [void]$emitArgument.Invoke($il,[object[]]@([System.Reflection.Emit.OpCodes]::Ldarg,[int16]$parameters.Length))
  $il.Emit([System.Reflection.Emit.OpCodes]::Call,$getErrorMethod)
  $il.Emit([System.Reflection.Emit.OpCodes]::Stind_I4)
  $il.Emit([System.Reflection.Emit.OpCodes]::Ldloc,$result)
  $il.Emit([System.Reflection.Emit.OpCodes]::Ret)
}
$checkedType = $checkedBuilder.CreateType()
$sizeOfTypeMethod = [System.Runtime.InteropServices.Marshal].GetMethod('SizeOf',[type[]]@([type]))
$entrySize = [uint32]$sizeOfTypeMethod.Invoke($null,[object[]]@($entryType))
$fileTimeSize = [int]$sizeOfTypeMethod.Invoke($null,[object[]]@($fileTimeType))
$expectedEntrySize = if ([IntPtr]::Size -eq 8) { 568 } else { 556 }
if ($entrySize -ne $expectedEntrySize -or $fileTimeSize -ne 8) { throw 'process_inventory_unreadable' }
function Convert-ProcessFileTime($value) {
  if (-not [BitConverter]::IsLittleEndian) { throw 'process_inventory_unreadable' }
  $bytes = [byte[]]::new(8)
  [BitConverter]::GetBytes([uint32]$value.Low).CopyTo($bytes,0)
  [BitConverter]::GetBytes([uint32]$value.High).CopyTo($bytes,4)
  return [BitConverter]::ToUInt64($bytes,0)
}
function Index-ProcessMetadata([object[]]$rows) {
  if ($null -eq $rows) { throw 'process_inventory_unreadable' }
  $result = [System.Collections.Generic.Dictionary[uint32,object]]::new()
  foreach ($row in $rows) {
    if ($null -eq $row -or $row.pid -is [string] -or $row.pid -is [bool] -or $row.parentPid -is [string] -or $row.parentPid -is [bool]) { throw 'process_inventory_unreadable' }
    $procId = [uint32]$row.pid; $parentId = [uint32]$row.parentPid
    if ($procId -ne $row.pid -or $parentId -ne $row.parentPid -or $result.ContainsKey($procId)) { throw 'process_inventory_unreadable' }
    $result.Add($procId,$row)
  }
  return ,$result
}
function Get-ProcessMetadata {
  [int]$nativeError = 0
  $handle = [ApCheckedProcessCall]::CreateToolhelp32Snapshot(0x00000002,0,[ref]$nativeError)
  if ($handle -eq [IntPtr]::new(-1)) { throw 'process_inventory_unreadable' }
  try {
    $rows = [System.Collections.Generic.List[object]]::new()
    $entry = [Activator]::CreateInstance($entryType)
    $entry.dwSize = $entrySize
    $found = [ApCheckedProcessCall]::Process32FirstW($handle,[ref]$entry,[ref]$nativeError)
    if (-not $found) { if ($nativeError -ne 18) { throw 'process_inventory_unreadable' }; return }
    do {
      $rows.Add(@{pid=[uint32]$entry.th32ProcessID;parentPid=[uint32]$entry.th32ParentProcessID})
      $entry.dwSize = $entrySize
      $found = [ApCheckedProcessCall]::Process32NextW($handle,[ref]$entry,[ref]$nativeError)
    } while ($found)
    if ($nativeError -ne 18) { throw 'process_inventory_unreadable' }
    return $rows.ToArray()
  } finally {
    $closed = [ApCheckedProcessCall]::CloseHandle($handle,[ref]$nativeError)
    if (-not $closed) { throw 'process_inventory_unreadable' }
  }
}
function Test-KnownOwnedExitChurn([object[]]$first, [object[]]$second, [object[]]$births, [uint64]$beforeFirst, [uint32[]]$seeds) {
  $a = Index-ProcessMetadata $first; $b = Index-ProcessMetadata $second
  $known = [System.Collections.Generic.HashSet[uint32]]::new()
  $exited = $false
  foreach ($seed in $seeds) {
    if ($seed -eq 0) { throw 'process_inventory_unreadable' }
    [void]$known.Add($seed)
    if ($a.ContainsKey($seed) -and -not $b.ContainsKey($seed)) { $exited = $true }
  }
  if (-not $exited) { return $false }
  # A new related PID cannot be forgotten if its parent exits during resampling.
  # Only already witnessed root/owned PIDs may take this one producer retry.
  foreach ($row in $first) { if ($known.Contains([uint32]$row.parentPid) -and -not $known.Contains([uint32]$row.pid)) { return $false } }
  foreach ($row in $second) { if ($known.Contains([uint32]$row.parentPid) -and -not $known.Contains([uint32]$row.pid)) { return $false } }
  # Empty seeds validate every metadata/birth DTO without relaxing Bind's rules.
  $stable = Index-ProcessMetadata @(Bind-ProcessMetadata $first $second $births $beforeFirst ([uint32[]]@()))
  $times = [System.Collections.Generic.Dictionary[uint32,uint64]]::new()
  foreach ($birth in $births) { $times.Add([uint32]$birth.pid,[uint64]$birth.creationTime) }
  foreach ($seed in $seeds) {
    if ($b.ContainsKey($seed) -and -not $stable.ContainsKey($seed)) { return $false }
    if ($a.ContainsKey($seed) -and -not $b.ContainsKey($seed) -and
      ($times.ContainsKey($seed) -and $times[$seed].CompareTo($beforeFirst) -gt 0)) { return $false }
  }
  return $true
}
function Bind-ProcessMetadata([object[]]$first, [object[]]$second, [object[]]$births, [uint64]$beforeFirst, [uint32[]]$seeds) {
  $a = Index-ProcessMetadata $first; $b = Index-ProcessMetadata $second
  if ($null -eq $births) { throw 'process_inventory_unreadable' }
  $times = [System.Collections.Generic.Dictionary[uint32,uint64]]::new()
  foreach ($birth in $births) {
    [uint64]$value = 0
    if ($null -eq $birth -or $birth.creationTime -isnot [string] -or $birth.creationTime -cnotmatch '^[0-9]+$' -or -not [uint64]::TryParse($birth.creationTime,[System.Globalization.NumberStyles]::None,[System.Globalization.CultureInfo]::InvariantCulture,[ref]$value) -or $times.ContainsKey([uint32]$birth.pid)) { throw 'process_inventory_unreadable' }
    $times.Add([uint32]$birth.pid,$value)
  }
  $stable = [System.Collections.Generic.Dictionary[uint32,object]]::new()
  foreach ($procId in $a.Keys) {
    if ($procId -ne 0 -and $b.ContainsKey($procId) -and $a[$procId].parentPid -eq $b[$procId].parentPid -and $times.ContainsKey($procId) -and $times[$procId].CompareTo($beforeFirst) -le 0) {
      $stable.Add($procId,@{pid=$procId;parentPid=[uint32]$b[$procId].parentPid;creationTime=$times[$procId].ToString([System.Globalization.CultureInfo]::InvariantCulture)})
    }
  }
  $possible = [System.Collections.Generic.HashSet[uint32]]::new()
  foreach ($seed in $seeds) { if ($seed -eq 0) { throw 'process_inventory_unreadable' }; [void]$possible.Add($seed) }
  do {
    $grew = $false
    foreach ($row in $first) { if ($possible.Contains([uint32]$row.parentPid) -and $possible.Add([uint32]$row.pid)) { $grew=$true } }
    foreach ($row in $second) { if ($possible.Contains([uint32]$row.parentPid) -and $possible.Add([uint32]$row.pid)) { $grew=$true } }
  } while ($grew)
  foreach ($row in $first) { if ($possible.Contains([uint32]$row.pid) -and -not $stable.ContainsKey([uint32]$row.pid)) { throw 'process_inventory_unreadable' } }
  foreach ($row in $second) { if ($possible.Contains([uint32]$row.pid) -and -not $stable.ContainsKey([uint32]$row.pid)) { throw 'process_inventory_unreadable' } }
  return $stable.Values
}
function Get-ProcessSnapshot([uint32[]]$seeds) {
  # One fresh pair inside the SAME helper and its original deadline may settle
  # an observed known-owned exit. No failed receipt or post-close recovery changes.
  for ($sample = 0; $sample -lt 2; $sample++) {
  $clock = [Activator]::CreateInstance($fileTimeType)
  [ApOwnedCodexProcess]::GetSystemTimePreciseAsFileTime([ref]$clock)
  $beforeFirst = Convert-ProcessFileTime $clock
  $first = @(Get-ProcessMetadata)
  $births = [System.Collections.Generic.List[object]]::new()
  $c = [Activator]::CreateInstance($fileTimeType); $e = [Activator]::CreateInstance($fileTimeType)
  $k = [Activator]::CreateInstance($fileTimeType); $u = [Activator]::CreateInstance($fileTimeType)
  [int]$nativeError = 0
  foreach ($row in $first) {
    if ($row.pid -eq 0) { continue }
    $handle = [ApCheckedProcessCall]::OpenProcess(0x00001000,$false,[uint32]$row.pid,[ref]$nativeError)
    if ($handle -eq [IntPtr]::Zero) { if ($nativeError -ne 5 -and $nativeError -ne 87) { throw 'process_inventory_unreadable' }; continue }
    try {
      $read = [ApCheckedProcessCall]::GetProcessTimes($handle,[ref]$c,[ref]$e,[ref]$k,[ref]$u,[ref]$nativeError)
      if (-not $read) { throw 'process_inventory_unreadable' }
      $births.Add(@{pid=[uint32]$row.pid;creationTime=(Convert-ProcessFileTime $c).ToString([System.Globalization.CultureInfo]::InvariantCulture)})
    } finally {
      $closed = [ApCheckedProcessCall]::CloseHandle($handle,[ref]$nativeError)
      if (-not $closed) { throw 'process_inventory_unreadable' }
    }
  }
  $second = @(Get-ProcessMetadata)
  if ($sample -eq 0 -and (Test-KnownOwnedExitChurn $first $second $births.ToArray() $beforeFirst $seeds)) { continue }
  break
  }
  return Bind-ProcessMetadata $first $second $births.ToArray() $beforeFirst $seeds
}
`;

const WINDOWS_SNAPSHOT = `
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false)
${WINDOWS_NATIVE_TYPES}
$hintPids = [System.Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('__HINTS__')) | ConvertFrom-Json
$rows = @(Get-ProcessSnapshot ([uint32[]]$hintPids))
ConvertTo-Json -InputObject $rows -Compress
`;

// OpenProcess + GetProcessTimes + TerminateProcess use the SAME handle. A PID
// recycled between inventory and termination can therefore never be killed.
const WINDOWS_TERMINATE = `
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false)
${WINDOWS_NATIVE_TYPES}
$targets = [System.Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('__TARGETS__')) | ConvertFrom-Json
$results = @($targets | ForEach-Object {
  $target = $_
  [int]$nativeError = 0
  $h = [ApCheckedProcessCall]::OpenProcess(0x00101001, $false, [uint32]$target.pid,[ref]$nativeError)
  if ($h -eq [IntPtr]::Zero) { @{pid=[int]$target.pid; status='unavailable'} }
  else {
    try {
      $c = [Activator]::CreateInstance($fileTimeType); $e = [Activator]::CreateInstance($fileTimeType)
      $k = [Activator]::CreateInstance($fileTimeType); $u = [Activator]::CreateInstance($fileTimeType)
      if (-not [ApCheckedProcessCall]::GetProcessTimes($h, [ref]$c, [ref]$e, [ref]$k, [ref]$u,[ref]$nativeError)) { @{pid=[int]$target.pid; status='unverified'} }
      elseif ((Convert-ProcessFileTime $c).ToString([System.Globalization.CultureInfo]::InvariantCulture) -ne $target.creationTime) { @{pid=[int]$target.pid; status='identity_changed'} }
      elseif ([ApCheckedProcessCall]::TerminateProcess($h, 1,[ref]$nativeError)) { @{pid=[int]$target.pid; status='terminated'} }
      else { @{pid=[int]$target.pid; status='termination_failed'} }
    } finally { if (-not [ApCheckedProcessCall]::CloseHandle($h,[ref]$nativeError)) { throw 'process_inventory_unreadable' } }
  }
})
ConvertTo-Json -InputObject $results -Compress
`;

// A stop still needs a fresh full inventory before it terminates anything.
// Reuse one short-lived helper for that inventory and the existing same-handle
// birth-checked termination, instead of paying two PowerShell cold starts before
// the mandatory independent post-close inventory. No cached row proves cleanup.
const WINDOWS_SCAN_AND_TERMINATE = WINDOWS_SNAPSHOT.replace("ConvertTo-Json -InputObject $rows -Compress", () => `
$seeds = [System.Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('__SEEDS__')) | ConvertFrom-Json
function Test-InventoryInteger($value, $minimum) {
  if ($null -eq $value -or $value -is [string] -or $value -is [bool]) { return $false }
  try { $number = [double]$value } catch { return $false }
  return -not [double]::IsNaN($number) -and -not [double]::IsInfinity($number) -and $number -ge $minimum -and $number -le 9007199254740991 -and [Math]::Truncate($number) -eq $number
}
function Compare-InventoryBirth([string]$a, [string]$b) {
  $a = $a.TrimStart('0'); $b = $b.TrimStart('0')
  if ($a.Length -ne $b.Length) { return $a.Length.CompareTo($b.Length) }
  return [string]::CompareOrdinal($a, $b)
}
$seen = @{}
foreach ($row in $rows) {
  if ($null -eq $row -or -not (Test-InventoryInteger $row.pid 1) -or -not (Test-InventoryInteger $row.parentPid 0) -or $row.creationTime -isnot [string] -or $row.creationTime -cnotmatch '^[0-9]+$') { throw 'process_inventory_unreadable' }
  $key = ([double]$row.pid).ToString('R', [System.Globalization.CultureInfo]::InvariantCulture)
  if ($seen.ContainsKey($key)) { throw 'process_inventory_unreadable' }
  $seen[$key] = $true
}
$byPid = @{}; foreach ($row in $rows) { $byPid[[int]$row.pid] = $row }
$owned = @{}
foreach ($seed in $seeds) {
  $live = $byPid[[int]$seed.pid]
  if ($live -and $live.creationTime -ceq $seed.creationTime -and $live.parentPid -eq $seed.parentPid) { $owned[[int]$live.pid] = $live }
}
$grew = $true
while ($grew) {
  $grew = $false
  foreach ($row in $rows) {
    $parent = $owned[[int]$row.parentPid]
    if (-not $owned.ContainsKey([int]$row.pid) -and $parent -and (Compare-InventoryBirth $row.creationTime $parent.creationTime) -ge 0) {
      $owned[[int]$row.pid] = $row; $grew = $true
    }
  }
}
$targets = @($owned.Values | Sort-Object -Property @{Expression={
  $depth = 0; $parent = $owned[[int]$_.parentPid]
  while ($parent -and $depth -lt $owned.Count) { $depth++; $parent = $owned[[int]$parent.parentPid] }
  $depth
};Descending=$true})
`) + WINDOWS_TERMINATE.slice(WINDOWS_TERMINATE.indexOf("$targets ="))
  .replace("$targets = [System.Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('__TARGETS__')) | ConvertFrom-Json", "")
  .replace("ConvertTo-Json -InputObject $results -Compress", "ConvertTo-Json -InputObject @{rows=$rows; results=$results} -Depth 6 -Compress");

/** One bounded trusted helper. The query and kill/close confirmation share the
 * given total budget. A timeout is not settled until close is witnessed; an
 * unconfirmed helper is a permanent uncertainty, never a recoverable sample.
 * spawnHelper is a programmatic DTO-test seam, not a CLI/provider capability. */
export async function trustedPowerShellJson(script, timeoutMs, { spawnHelper = spawn, deadlineAt = Infinity, signal } = {}) {
  if (typeof script !== "string" || typeof spawnHelper !== "function" || !Number.isSafeInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > MAX_HELPER_TIMEOUT_MS
    || !(deadlineAt === Infinity || Number.isFinite(deadlineAt)) || signal !== undefined && !(signal instanceof AbortSignal))
    throw new TypeError("Invalid bounded process helper limit.");
  const helperStartedAt = performance.now(), helperDeadlineAt = Math.min(helperStartedAt + timeoutMs, deadlineAt);
  const totalMs = Math.floor(helperDeadlineAt - helperStartedAt);
  if (totalMs <= 0 || signal?.aborted) throw Object.assign(new Error("process_helper_timeout"), { helperCloseConfirmed: true });
  const closeReserveMs = closeReserveOf(totalMs);
  const environment = { ...process.env }; delete environment.PSModulePath;
  return new Promise((resolve, reject) => {
    let settled = false, bytes = 0, timer, closeTimer, failure = null, child;
    const chunks = [];
    const finish = (error, value, closeConfirmed) => {
      if (settled) return;
      // A delayed close callback can run before an already-expired timer. It
      // cannot turn an over-budget query into success; actual close still stays
      // a witnessed fact and any timeout retains the original live-root rules.
      if (!error && performance.now() > helperDeadlineAt) { error = "process_helper_timeout"; failure ??= error; }
      settled = true; clearTimeout(timer); clearTimeout(closeTimer); signal?.removeEventListener("abort", onAbort);
      child?.stdout?.destroy(); child?.unref();
      if (error) reject(Object.assign(new Error(error), { helperCloseConfirmed: closeConfirmed,
        ...(failure ? { helperFailureReason: failure } : {}) })); else resolve(value);
    };
    const stop = reason => { if (settled) return; failure ??= reason; try { child?.kill("SIGKILL"); } catch { /* Close must still be witnessed. */ } };
    const onAbort = () => { stop("process_helper_timeout"); finish("process_helper_close_unconfirmed", null, false); };
    try { child = spawnHelper("powershell.exe", ["-NoLogo", "-NoProfile", "-NonInteractive", "-Command", script],
      { windowsHide: true, shell: false, env: environment, stdio: ["ignore", "pipe", "ignore"] }); }
    catch { finish("process_helper_start_failed", null, true); return; }
    timer = setTimeout(() => stop("process_helper_timeout"), Math.max(0, helperDeadlineAt - closeReserveMs - performance.now()));
    closeTimer = setTimeout(() => { stop("process_helper_timeout"); finish("process_helper_close_unconfirmed", null, false); }, Math.max(0, helperDeadlineAt - performance.now()));
    signal?.addEventListener("abort", onAbort, { once: true });
    if (signal?.aborted) { onAbort(); return; }
    child.once("error", () => stop("process_helper_start_failed"));
    child.stdout.on("data", chunk => {
      bytes += chunk.length;
      if (bytes > 1024 * 1024) stop("process_helper_output_limit");
      else chunks.push(chunk);
    });
    child.once("close", code => {
      if (failure || code !== 0) { finish(failure ?? "process_helper_failed", null, true); return; }
      try { finish(null, JSON.parse(Buffer.concat(chunks).toString("utf8").replace(/^\uFEFF/, "")), true); }
      catch { finish("process_helper_unreadable", null, true); }
    });
  });
}

async function linuxSnapshot() {
  const rows = [];
  for (const name of await fs.readdir("/proc")) {
    if (!/^\d+$/.test(name)) continue;
    try {
      const text = await fs.readFile(`/proc/${name}/stat`, "utf8"), fields = text.slice(text.lastIndexOf(")") + 2).split(" ");
      rows.push({ pid: Number(name), parentPid: Number(fields[1]), groupPid: Number(fields[2]), creationTime: fields[19] });
    } catch { /* Processes can exit while the inventory is read. */ }
  }
  return rows;
}

function windowsInventoryScript(script, context, additionalPids = []) {
  const hints = [...(context.expectedRootPid === undefined ? [] : [context.expectedRootPid]), ...(context.knownOwnedPids ?? []), ...additionalPids];
  if (!hints.every(positivePid)) throw new Error("process_identity_invalid");
  return script.replace("__HINTS__", Buffer.from(JSON.stringify([...new Set(hints)])).toString("base64"));
}

export async function processSnapshot(timeoutMs = DEFAULT_HELPER_TIMEOUT_MS, context = {}) {
  if (process.platform === "win32") return trustedPowerShellJson(windowsInventoryScript(WINDOWS_SNAPSHOT, context), timeoutMs, context);
  if (process.platform === "linux") return linuxSnapshot();
  throw new Error("process_inventory_platform_unsupported");
}

/** Fresh all-process discovery plus exact-handle termination, within one helper
 * budget. The returned rows PRECEDE termination and cannot certify final exit. */
export async function scanAndTerminateVerifiedProcesses(root, known, timeoutMs = DEFAULT_HELPER_TIMEOUT_MS, context = {}) {
  if (process.platform !== "win32") throw new Error("process_termination_platform_unsupported");
  if (!validIdentity(root) || !Array.isArray(known) || !known.every(validIdentity)) throw new Error("process_identity_invalid");
  const seeds = [...new Map([root, ...known].map(row => [identityKey(row), row])).values()];
  const encoded = Buffer.from(JSON.stringify(seeds)).toString("base64");
  const script = windowsInventoryScript(WINDOWS_SCAN_AND_TERMINATE.replace("__SEEDS__", encoded), context, seeds.map(row => row.pid));
  const result = await trustedPowerShellJson(script, timeoutMs, context);
  if (!result || !Array.isArray(result.rows) || !Array.isArray(result.results)) throw new Error("process_inventory_unreadable");
  return result.rows;
}

export async function terminateVerifiedProcesses(targets, { root, timeoutMs = DEFAULT_HELPER_TIMEOUT_MS, deadlineAt, signal } = {}) {
  if (!targets.length) return;
  if (!targets.every(validIdentity)) throw new Error("process_identity_invalid");
  if (process.platform === "win32") {
    const encoded = Buffer.from(JSON.stringify(targets.map(({ pid, creationTime }) => ({ pid, creationTime })))).toString("base64");
    await trustedPowerShellJson(WINDOWS_TERMINATE.replace("__TARGETS__", encoded), timeoutMs, { deadlineAt, signal });
    return; // A subsequent inventory, not TerminateProcess's return, proves exit.
  }
  if (process.platform !== "linux" || !root) throw new Error("process_termination_platform_unsupported");
  const current = await linuxSnapshot();
  const member = current.find(row => row.groupPid === root.pid && targets.some(target => identityKey(target) === identityKey(row)));
  if (!member) throw new Error("owned_process_group_unwitnessed");
  try { process.kill(-root.pid, "SIGKILL"); } catch (error) { if (error.code !== "ESRCH") throw new Error("owned_process_group_termination_failed", { cause: error }); }
}

/** Captures bounded byte prefixes AND hashes/counts of every byte observed until
 * settlement. Truncated or unconfirmed logs are never complete-answer evidence. */
export async function runCodexProcess({ executable, args, cwd, input = "", env = process.env,
  timeoutMs = 90 * 60_000, cleanupGraceMs = 15_000, maxOutputBytes = 32 * 1024 * 1024,
  inventoryHelperTimeoutMs = DEFAULT_HELPER_TIMEOUT_MS,
  pollMs = process.platform === "win32" ? 1000 : 100, signalTarget = process,
  snapshot = processSnapshot, terminate = terminateVerifiedProcesses,
  combinedScan = snapshot === processSnapshot && terminate === terminateVerifiedProcesses ? scanAndTerminateVerifiedProcesses : null,
  signal: abortSignal }) {
  if (abortSignal !== undefined && !(abortSignal instanceof AbortSignal)) throw new TypeError("Invalid Codex abort signal.");
  if (combinedScan !== null && typeof combinedScan !== "function") throw new TypeError("Invalid combined cleanup helper.");
  for (const [value, maximum] of [[timeoutMs, 90 * 60_000], [cleanupGraceMs, 15_000], [maxOutputBytes, 256 * 1024 * 1024], [pollMs, 5000], [inventoryHelperTimeoutMs, MAX_HELPER_TIMEOUT_MS]])
    if (!Number.isSafeInteger(value) || value < 1 || value > maximum) throw new TypeError("Invalid bounded Codex process limit.");
  // Only this known implementation launches the bounded Windows physical helper. Provided
  // callbacks (including wrappers around it) keep their existing remaining-budget contract;
  // they are not presumed fast or silently granted this different scheduling policy.
  const windowsPeriodicPolicy = process.platform === "win32" && snapshot === processSnapshot;
  const startedAt = Date.now(), startedPerformance = performance.now(), stdout = [], stderr = [];
  const hashes = { stdout: createHash("sha256"), stderr: createHash("sha256") };
  const observed = { stdout: 0, stderr: 0 }, captured = { stdout: 0, stderr: 0 };
  const stopReasons = [], errors = new Set();
  const inventory = { schemaVersion: windowsPeriodicPolicy ? WINDOWS_INVENTORY_SCHEMA : INVENTORY_SCHEMA,
    ...(windowsPeriodicPolicy ? { periodicPolicy: WINDOWS_PERIODIC_POLICY } : {}), failureLimit: INVENTORY_FAILURE_LIMIT,
    helperTimeoutMs: inventoryHelperTimeoutMs, cleanupDeadlineElapsedMs: null,
    periodicMinimumRemainingMs: windowsPeriodicPolicy ? inventoryHelperTimeoutMs : closeReserveOf(inventoryHelperTimeoutMs),
    latePeriodicSkips: { count: 0, limit: HELPER_SKIP_COUNT_LIMIT, truncated: false,
      reason: windowsPeriodicPolicy ? WINDOWS_PERIODIC_SKIP_REASON : "native_remaining_below_helper_close_reserve", successfulInventoryOrRecovery: false },
    attempts: 0, failures: 0, eventsTruncated: false, events: [], closeElapsedMs: null, finalScan: null };
  const elapsed = () => Math.floor(performance.now() - startedPerformance);
  const live = () => child?.exitCode === null && child?.signalCode === null && !closeConfirmed;
  let child, deadline, poll, cleanupTimer, pendingScan, finalizing = false, settled = false, inventoryBlocked = false, unclosedTermination = false;
  let postcloseWakePending = false, cleanupBackoff = null;
  const helperStop = new AbortController();
  let root = null, known = [], current = { owned: [], unverified: [] }, exitCode = null, signal = null, startupError = null, closeConfirmed = false;
  const scan = async (phase, remaining = () => Math.floor(timeoutMs - (performance.now() - startedPerformance)), stopInScan = false) => {
    // Serialize physical helpers, but never use an older in-flight result as a
    // new cleanup/recovery observation. The cleanup timer still dominates a hang.
    while (pendingScan) await pendingScan;
    if (settled || inventoryBlocked || finalizing && phase !== "cleanup") return false;
    const remainingMs = Math.floor(remaining());
    if (remainingMs <= 0) return false;
    const queryStartedElapsedMs = performance.now() - startedPerformance, startedElapsedMs = Math.floor(queryStartedElapsedMs);
    const budgetDeadlineElapsedMs = phase === "cleanup" ? inventory.cleanupDeadlineElapsedMs : timeoutMs;
    const availableMs = Math.floor(Math.min(remaining(), budgetDeadlineElapsedMs - queryStartedElapsedMs));
    if (availableMs <= 0) return false; // No sequence, physical helper or invented 1ms after expiry.
    if (phase === "periodic" && availableMs < inventory.periodicMinimumRemainingMs) {
      if (inventory.latePeriodicSkips.count < HELPER_SKIP_COUNT_LIMIT) inventory.latePeriodicSkips.count++;
      else inventory.latePeriodicSkips.truncated = true;
      // Not an observation, identity or recovery. Initial/fresh post-close scans stay mandatory.
      // Wider gaps cannot prove global ancestry: an unseen, already-exited intermediary stays unknown.
      return null;
    }
    const sequence = ++inventory.attempts, liveAtStart = live(), closedAtStart = closeConfirmed;
    const terminateThisScan = stopInScan && root !== null && !closedAtStart;
    const queryBudgetMs = Math.min(inventoryHelperTimeoutMs, availableMs), queryDeadlineElapsedMs = queryStartedElapsedMs + queryBudgetMs;
    const queryBudget = { queryBudgetMs, budgetDeadlineElapsedMs, queryStartedElapsedMs, queryDeadlineElapsedMs };
    if (phase === "cleanup") {
      inventory.finalScan = null;
      // Only an actually starting post-close physical query consumes the wake.
      if (closedAtStart) postcloseWakePending = false;
    }
    pendingScan = (async () => {
      try {
      const context = { deadlineAt: startedPerformance + queryDeadlineElapsedMs, signal: helperStop.signal, phase,
        expectedRootPid: child.pid, knownOwnedPids: known.map(row => row.pid) };
      const rows = await (terminateThisScan ? combinedScan(root, known, queryBudgetMs, context) : snapshot(queryBudgetMs, context));
      if (settled) return false; // Late callbacks cannot change an immutable receipt.
      if (performance.now() - startedPerformance > queryDeadlineElapsedMs)
        throw Object.assign(new Error("process_helper_timeout"), { helperCloseConfirmed: true });
      if (!Array.isArray(rows) || !rows.every(validIdentity) || new Set(rows.map(row => row.pid)).size !== rows.length)
        throw new Error("process_inventory_unreadable");
      if (!root && live()) {
        const candidate = rows.find(row => row.pid === child.pid && row.parentPid === process.pid && validIdentity(row));
        // Windows file times are exact kernel creation times, not a PID/name guess.
        const earliest = BigInt(startedAt + 11644473600000) * 10000n;
        if (candidate && (process.platform !== "win32" || BigInt(candidate.creationTime) >= earliest)) root = candidate;
      }
      if (root && live() && rows.some(row => row.pid === root.pid && !sameIdentity(row, root)))
        errors.add("process_identity_changed");
      current = ownedProcessTree(root, rows, known);
      known = [...new Map([...known, ...current.owned].map(row => [identityKey(row), row])).values()];
      if (!root && positivePid(child?.pid)) current.unverified.push(...rows.filter(row => row.parentPid === child.pid));
      const finishedMonotonicElapsedMs = performance.now() - startedPerformance, finishedElapsedMs = Math.floor(finishedMonotonicElapsedMs);
      const sameLiveRoot = !finalizing && liveAtStart && live() && root
        && rows.some(row => sameIdentity(row, root)) && !current.unverified.length;
      if (sameLiveRoot) {
        for (const event of inventory.events) if (event.recoverable && !event.recoveredBy
          && (event.rootIdentity === null || sameIdentity(event.rootIdentity, root))) {
          event.recoveredBy = { sequence, startedElapsedMs, finishedElapsedMs, finishedMonotonicElapsedMs, ...queryBudget, liveAtFinish: true, rootIdentity: { ...root } };
        }
        if (!inventory.eventsTruncated && inventory.failures <= INVENTORY_FAILURE_LIMIT
          && inventory.events.length === inventory.failures && inventory.events.every(event => event.recoveredBy))
          errors.delete("process_inventory_failed"); // Only this individually witnessed transient category.
      }
      if (phase === "cleanup" && closedAtStart && closeConfirmed && inventory.closeElapsedMs !== null
        && startedElapsedMs >= inventory.closeElapsedMs)
        inventory.finalScan = { sequence, phase, startedElapsedMs, finishedElapsedMs, finishedMonotonicElapsedMs, ...queryBudget, closedAtStart: true };
      return terminateThisScan ? "termination_in_scan" : true;
      } catch (error) {
        if (settled) return false;
        const reason = inventoryReason(error), liveAtFinish = live();
        const finishedMonotonicElapsedMs = performance.now() - startedPerformance, finishedElapsedMs = Math.floor(finishedMonotonicElapsedMs);
        const helperUnclosed = reason === "process_helper_close_unconfirmed" || error?.helperCloseConfirmed === false;
        if (helperUnclosed) {
          inventoryBlocked = true;
          if (terminateThisScan) unclosedTermination = true;
          errors.add("process_helper_close_unconfirmed");
        }
        inventory.failures++;
        const recoverable = ["initial", "periodic"].includes(phase) && INVENTORY_RETRY_REASONS.has(reason)
          && !helperUnclosed && !finalizing && liveAtStart && liveAtFinish && inventory.failures <= INVENTORY_FAILURE_LIMIT;
        if (inventory.events.length < INVENTORY_EVENT_LIMIT) inventory.events.push({ sequence, phase, reason,
          startedElapsedMs, finishedElapsedMs, finishedMonotonicElapsedMs, ...queryBudget, liveAtStart, liveAtFinish, recoverable,
          ...(helperUnclosed ? { helperCloseConfirmed: false, helperFailureReason: INVENTORY_RETRY_REASONS.has(error?.helperFailureReason) ? error.helperFailureReason : "process_inventory_unknown" } : {}),
          rootIdentity: root ? { ...root } : null, recoveredBy: null });
        else inventory.eventsTruncated = true;
        errors.add("process_inventory_failed");
        if (helperUnclosed) queueMicrotask(() => requestStop("process_helper_close_unconfirmed"));
        return false;
      }
    })().finally(() => { pendingScan = null; });
    return pendingScan;
  };
  const monitor = async phase => {
    let ok = await scan(phase);
    if (ok === null) return;
    // At most three failed observations in the entire invocation can recover.
    // Retry only the local query, with the original execution deadline unchanged.
    while (!ok && !finalizing && !settled && !inventoryBlocked && inventory.failures <= INVENTORY_FAILURE_LIMIT
      && inventory.events.at(-1)?.recoverable && !inventory.events.at(-1).recoveredBy) {
      if (performance.now() - startedPerformance >= timeoutMs) return;
      ok = await scan("periodic");
      if (ok === null) return;
    }
  };
  const scheduleScan = () => {
    if (finalizing || settled || inventoryBlocked) return;
    poll = setTimeout(() => { void monitor("periodic").finally(scheduleScan); }, pollMs);
  };
  let resolveFinished;
  const finished = new Promise(resolve => { resolveFinished = resolve; });
  const finishCleanupBackoff = waiting => {
    // A stale, already queued timer cannot wake a later cleanup iteration.
    if (!waiting || cleanupBackoff !== waiting) return;
    cleanupBackoff = null; clearTimeout(waiting.timer); waiting.resolve();
  };
  const settle = confirmed => {
    if (settled) return;
    settled = true; clearTimeout(deadline); clearTimeout(poll); clearTimeout(cleanupTimer);
    finishCleanupBackoff(cleanupBackoff);
    helperStop.abort(); // No trusted query may outlive the original invocation/cleanup bound.
    if (!confirmed) {
      child?.stdout?.destroy(); child?.stderr?.destroy(); child?.stdin?.destroy(); child?.unref();
    }
    resolveFinished(confirmed);
  };
  const finishOwned = () => {
    if (finalizing || settled) return;
    finalizing = true; clearTimeout(deadline); clearTimeout(poll);
    inventory.cleanupDeadlineElapsedMs = Math.min(elapsed() + cleanupGraceMs, timeoutMs + cleanupGraceMs);
    const end = startedPerformance + inventory.cleanupDeadlineElapsedMs;
    cleanupTimer = setTimeout(() => { errors.add("owned_process_exit_unconfirmed"); settle(false); }, Math.max(0, end - performance.now()));
    void (async () => {
      while (!settled) {
        const remaining = Math.floor(end - performance.now());
        if (remaining <= 0) return;
        try {
          if (inventoryBlocked) {
            // A new inventory is forbidden after an unclosed helper. Exact
            // kernel-identity termination may still bound known owned members,
            // but no cached snapshot can establish cleanup or a passing receipt.
            try {
              if (current.owned.length && !unclosedTermination) await terminate(current.owned, { root, timeoutMs: Math.max(1, Math.min(inventoryHelperTimeoutMs, remaining)), deadlineAt: end, signal: helperStop.signal });
            } catch { errors.add("owned_process_cleanup_failed"); }
            finally { errors.add("owned_process_exit_unconfirmed"); settle(false); }
            return;
          }
          const stopInScan = process.platform === "win32" && combinedScan !== null
            && !closeConfirmed && stopReasons.length > 0;
          const ok = await scan("cleanup", () => Math.floor(end - performance.now()), stopInScan);
          if (settled) return;
          if (ok) {
            if (!current.owned.length && !current.unverified.length && closeConfirmed
              && inventory.finalScan?.sequence === inventory.attempts) { settle(true); return; }
            if (current.unverified.length) errors.add("unverified_descendant_not_terminated");
            if (current.owned.length && ok !== "termination_in_scan") {
              await terminate(current.owned, { root, timeoutMs: Math.max(1, Math.min(inventoryHelperTimeoutMs, Math.floor(end - performance.now()))), deadlineAt: end, signal: helperStop.signal });
            }
          }
        } catch (error) {
          errors.add("owned_process_cleanup_failed");
          if (error?.helperCloseConfirmed === false || inventoryReason(error) === "process_helper_close_unconfirmed") {
            inventoryBlocked = true; unclosedTermination = true; errors.add("process_helper_close_unconfirmed");
          }
        }
        if (!settled) {
          // A close during scan/termination requests one NEW post-close query.
          // Already-closed residual descendants retain the original cadence.
          if (postcloseWakePending) { postcloseWakePending = false; continue; }
          await new Promise(resolve => {
            const waiting = { timer: null, resolve };
            cleanupBackoff = waiting;
            waiting.timer = setTimeout(() => finishCleanupBackoff(waiting), Math.min(100, Math.max(1, end - performance.now())));
          });
        }
      }
    })();
  };
  const requestStop = reason => {
    if (settled) return;
    if (!stopReasons.includes(reason)) stopReasons.push(reason);
    // Only the first stop ends execution. A late abort must retain a genuinely
    // expired window even if its deadline callback was delayed; later cleanup
    // events must not relabel an earlier in-window stop as a timeout.
    if (!finalizing && performance.now() - startedPerformance > timeoutMs && !stopReasons.includes("timeout")) stopReasons.push("timeout");
    finishOwned();
  };
  const onInterrupt = () => requestStop("SIGINT"), onTerminate = () => requestStop("SIGTERM");
  const onAbort = () => {
    if (child) requestStop("aborted");
    else {
      if (!stopReasons.includes("aborted")) stopReasons.push("aborted");
      closeConfirmed = true; settle(true); // No child was started; do not invent an owned identity or scan unrelated processes.
    }
  };
  const take = (name, chunk) => {
    if (settled) return;
    observed[name] += chunk.length; hashes[name].update(chunk);
    const available = Math.max(0, maxOutputBytes - captured.stdout - captured.stderr), part = chunk.subarray(0, available);
    if (part.length) { (name === "stdout" ? stdout : stderr).push(part); captured[name] += part.length; }
    if (observed.stdout + observed.stderr > maxOutputBytes) requestStop("output_limit");
  };
  try {
    signalTarget.on("SIGINT", onInterrupt); signalTarget.on("SIGTERM", onTerminate);
    abortSignal?.addEventListener("abort", onAbort, { once: true });
    try {
      // Listener installation and this check precede the original synchronous spawn, without an await gap.
      if (abortSignal?.aborted) onAbort();
      else {
      child = spawn(executable, args, { cwd, env, windowsHide: true, shell: false, detached: process.platform !== "win32", stdio: ["pipe", "pipe", "pipe"] });
      child.stdout.on("data", chunk => take("stdout", chunk)); child.stderr.on("data", chunk => take("stderr", chunk));
      child.stdin.on("error", () => {});
      child.once("error", error => { startupError = error.code ?? "spawn_failed"; requestStop("startup_error"); });
      child.once("exit", (code, exitedSignal) => { exitCode = code; signal = exitedSignal; });
      child.once("close", (code, exitedSignal) => {
        if (settled) return;
        exitCode = code; signal = exitedSignal; closeConfirmed = true;
        inventory.closeElapsedMs = elapsed();
        postcloseWakePending = true;
        finishCleanupBackoff(cleanupBackoff);
        if (!finalizing && performance.now() - startedPerformance > timeoutMs) requestStop("timeout"); else finishOwned();
      });
      deadline = setTimeout(() => { if (!finalizing && !settled) requestStop("timeout"); }, timeoutMs);
      void monitor("initial").finally(scheduleScan);
      child.stdin.end(input);
      }
    } catch (error) { startupError = error.code ?? "spawn_failed"; stopReasons.push("startup_error"); closeConfirmed = true; settle(true); }
    const cleanupConfirmed = await finished;
    const outputLimitExceeded = stopReasons.includes("output_limit"), logsComplete = closeConfirmed && !outputLimitExceeded;
    return { stdoutBytes: Buffer.concat(stdout), stderrBytes: Buffer.concat(stderr), receipt: {
      schemaVersion: "lightweight-codex-process-v1", pid: child?.pid ?? null, exitCode, signal, startupError,
      startedAt: new Date(startedAt).toISOString(), elapsedMs: Math.round(performance.now() - startedPerformance),
      timedOut: stopReasons.includes("timeout"), interrupted: stopReasons.find(reason => reason === "SIGINT" || reason === "SIGTERM" || reason === "aborted") ?? null,
      outputLimitExceeded, stopReasons, timeoutMs, cleanupGraceMs, maxOutputBytes, inventoryHelperTimeoutMs, closeConfirmed, cleanupConfirmed, logsComplete,
      observedBytes: observed, capturedBytes: captured, observedSha256: { stdout: hashes.stdout.digest("hex"), stderr: hashes.stderr.digest("hex") },
      rootIdentity: root, remainingOwned: cleanupConfirmed ? [] : current.owned.map(({ pid, creationTime }) => ({ pid, creationTime })),
      unverifiedDescendantPids: current.unverified.map(row => row.pid), cleanupErrors: [...errors],
      inventoryVerification: structuredClone(inventory),
      ...(windowsPeriodicPolicy ? { inventoryPeriodicPolicy: WINDOWS_PERIODIC_POLICY } : {}),
      passed: exitCode === 0 && signal === null && startupError === null && stopReasons.length === 0 && cleanupConfirmed && logsComplete
        && validIdentity(root) && errors.size === 0 && inventoryVerificationFindings(inventory, {
          elapsedMs: elapsed(), rootIdentity: root, timeoutMs, cleanupGraceMs, inventoryHelperTimeoutMs,
          ...(windowsPeriodicPolicy ? { inventoryPeriodicPolicy: WINDOWS_PERIODIC_POLICY } : {}) }).length === 0,
    } };
  } finally {
    clearTimeout(deadline); clearTimeout(poll); clearTimeout(cleanupTimer);
    finishCleanupBackoff(cleanupBackoff);
    signalTarget.removeListener("SIGINT", onInterrupt); signalTarget.removeListener("SIGTERM", onTerminate);
    abortSignal?.removeEventListener("abort", onAbort);
  }
}
