// Neutral runtime seam tests only. No real PowerShell, Native, provider, task,
// process termination, account metadata or scientific/session output is used.
// On Linux the real read-only /proc branch is checked instead of adding a skip.
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { promises as fs } from 'node:fs';
import test from 'node:test';
import { processSnapshot, trustedPowerShellJson } from '../lightweight/blind/codexProcess.mjs';

const HELPER_BUDGET_MS = 10000; // The newly authorized Windows helper default; identity and close requirements are unchanged.
const rows = [
  { pid: 900001, parentPid: 900000, creationTime: '134367069705857014' },
  { pid: 900002, parentPid: 900001, creationTime: '134367069705901472' },
  { pid: 900003, parentPid: 700001, creationTime: '134367069705901473' },
];

// The gate sees argv actually supplied by processSnapshot -> trustedPowerShellJson.
// It is intentionally stricter than merely finding a substring in source text.
// It does NOT claim that processSnapshot itself validates arbitrary row schemas;
// that remains the unchanged responsibility of runCodexProcess's scan contract.
function snapshotCommandGate(executable, args, options) {
  assert.equal(executable, 'powershell.exe');
  assert.equal(args.length, 5);
  assert.deepEqual(args.slice(0, 4), ['-NoLogo', '-NoProfile', '-NonInteractive', '-Command']);
  const script = args[4];
  assert.equal(typeof script, 'string');
  assert.match(script, /CreateToolhelp32Snapshot\(0x00000002,0,\[ref\]\$nativeError\)/);
  assert.doesNotMatch(script, /\s-(?:Filter|Query|KeyOnly|Shallow)\b/i);
  assert.doesNotMatch(script, /\bWhere-Object\b/i);
  assert.doesNotMatch(script, /\bCreationDate\b/);
  assert.doesNotMatch(script, /Add-Type|CSharpCodeProvider|RunAndSave|Get-CimInstance|GetProcessById|\.szExeFile/);
  assert.match(script, /DefineDynamicAssembly\([^\n]*AssemblyBuilderAccess\]::Run\)/);
  assert.match(script, /Public,Sealed,SequentialLayout,UnicodeClass,BeforeFieldInit/);
  assert.match(script, /DefineField\('th32DefaultHeapID', \[UIntPtr\]/);
  assert.match(script, /MarshalAsAttribute\]\.GetField\('SizeConst'\)\)[^\n]*260/);
  assert.match(script, /GetMethod\('SizeOf',\[type\[\]\]@\(\[type\]\)\)/);
  assert.match(script, /\$entrySize = \[uint32\]\$sizeOfTypeMethod.Invoke\(\$null,\[object\[\]\]@\(\$entryType\)\)/);
  assert.match(script, /\$entry.dwSize = \$entrySize/);
  assert.match(script, /Define-ProcessImport 'Process32FirstW'/);
  assert.match(script, /Define-ProcessImport 'Process32NextW'/);
  assert.match(script, /'SetLastError','ExactSpelling','EntryPoint','CallingConvention','CharSet','PreserveSig'/);
  assert.match(script, /GetMethodImplementationFlags\(\) -bor \[System.Reflection.MethodImplAttributes\]::PreserveSig/);
  assert.match(script, /\$handle -eq \[IntPtr\]::new\(-1\)/);
  assert.equal((script.match(/\$nativeError -ne 18/g) ?? []).length, 2);
  assert.match(script, /finally \{[\s\S]*CloseHandle\(\$handle,\[ref\]\$nativeError\)[\s\S]*if \(-not \$closed\) \{ throw 'process_inventory_unreadable' \}/);
  assert.match(script, /BitConverter\]::ToUInt64\(\$bytes,0\)/);
  assert.match(script, /GetProcessTimes\(\$handle,\[ref\]\$c,\[ref\]\$e,\[ref\]\$k,\[ref\]\$u,\[ref\]\$nativeError\)/);
  assert.match(script, /creationTime=\(Convert-ProcessFileTime \$c\).ToString\(\[System.Globalization.CultureInfo\]::InvariantCulture\)/);
  assert.match(script, /GetSystemTimePreciseAsFileTime\(\[ref\]\$clock\)[\s\S]*\$beforeFirst = Convert-ProcessFileTime \$clock[\s\S]*\$first = @\(Get-ProcessMetadata\)/);
  assert.match(script, /\$times\[\$procId\]\.CompareTo\(\$beforeFirst\) -le 0/);
  assert.match(script, /\$second = @\(Get-ProcessMetadata\)/);
  assert.match(script, /foreach \(\$row in \$first\) \{ if \(\$possible.Contains/);
  assert.match(script, /foreach \(\$row in \$second\) \{ if \(\$possible.Contains/);
  assert.match(script, /\$rows = @\(Get-ProcessSnapshot \(\[uint32\[\]\]\$hintPids\)\)/);
  assert.match(script, /ConvertTo-Json -InputObject \$rows -Compress/);
  assert.equal(options.windowsHide, true);
  assert.equal(options.shell, false);
  assert.deepEqual(options.stdio, ['ignore', 'pipe', 'ignore']);
  assert.equal(Object.hasOwn(options.env, 'PSModulePath'), false);
}

function helperFixture({ body = JSON.stringify(rows), code = 0, gate = snapshotCommandGate } = {}) {
  const stats = { calls: 0, kills: 0, closes: 0, active: 0, rejectedByGate: 0 };
  const spawnHelper = (executable, args, options) => {
    stats.calls++;
    try { gate(executable, args, options); }
    catch (error) { stats.rejectedByGate++; throw error; }
    const child = new EventEmitter();
    child.stdout = Object.assign(new EventEmitter(), { destroy() {} });
    child.unref = () => {};
    child.kill = () => { stats.kills++; throw new Error('SYNTHETIC_HELPER_MUST_CLOSE_NORMALLY'); };
    stats.active++;
    queueMicrotask(() => {
      child.stdout.emit('data', Buffer.from(body));
      stats.active--; stats.closes++;
      child.emit('close', code);
    });
    return child;
  };
  return { spawnHelper, stats };
}

function assertRows(value) {
  assert.ok(Array.isArray(value));
  assert.ok(value.length > 0);
  assert.ok(value.every(row => row && Number.isSafeInteger(row.pid) && row.pid > 0
    && Number.isSafeInteger(row.parentPid) && row.parentPid >= 0
    && typeof row.creationTime === 'string' && /^\d+$/.test(row.creationTime)));
  assert.equal(new Set(value.map(row => row.pid)).size, value.length);
}

async function assertRealLinuxInventory() {
  const actual = await processSnapshot();
  assertRows(actual);
  const self = actual.find(row => row.pid === process.pid);
  assert.ok(self, 'the real Linux inventory must contain this live test process');
  const text = await fs.readFile(`/proc/${process.pid}/stat`, 'utf8');
  const fields = text.slice(text.lastIndexOf(')') + 2).split(' ');
  assert.equal(self.parentPid, Number(fields[1]));
  assert.equal(self.creationTime, fields[19], 'retain the exact original /proc start-time string');
}

test('Codex snapshot: actual Windows helper enumerates full PID/parent metadata and retains exact-identity DTOs; Linux uses real /proc', async () => {
  if (process.platform === 'linux') { await assertRealLinuxInventory(); return; }
  if (process.platform !== 'win32') {
    await assert.rejects(processSnapshot(), { message: 'process_inventory_platform_unsupported' });
    return;
  }
  const fixture = helperFixture();
  const actual = await processSnapshot(HELPER_BUDGET_MS, { spawnHelper: fixture.spawnHelper });
  assertRows(actual);
  assert.deepEqual(actual, rows, 'unrelated/unknown-parent PIDs must not be filtered and FileTime strings must stay byte-exact');
  assert.ok(BigInt(actual[0].creationTime) > BigInt(Number.MAX_SAFE_INTEGER));
  assert.equal(actual[0].creationTime, '134367069705857014');
  assert.equal(actual[2].parentPid, 700001, 'do not narrow the snapshot to an already-known owned tree');
  assert.deepEqual(fixture.stats, { calls: 1, kills: 0, closes: 1, active: 0, rejectedByGate: 0 });
});

test('Codex snapshot strict runtime seam refuses incomplete inventories, instance filters and lossy birth scripts', async () => {
  const incompatibleScripts = [
    '$rows = @(Get-CimInstance Win32_Process | ForEach-Object { }); ConvertTo-Json -InputObject $rows -Compress',
    '$rows = @(Get-CimInstance Win32_Process -Property ProcessId,ParentProcessId -Filter "ProcessId=900001" | ForEach-Object { }); ConvertTo-Json -InputObject $rows -Compress',
    '$rows = @(Get-CimInstance Win32_Process -Property ProcessId,ParentProcessId | Where-Object { $_.ProcessId -eq 900001 }); ConvertTo-Json -InputObject $rows -Compress',
    '$rows = @(Get-CimInstance Win32_Process -Property ProcessId,ParentProcessId | ForEach-Object { @{creationTime=[long]$_.CreationDate.Ticks} }); ConvertTo-Json -InputObject $rows -Compress',
    'CreateToolhelp32Snapshot(0x00000001, 900001); ConvertTo-Json -InputObject $rows -Compress',
    'CreateToolhelp32Snapshot(0x00000002, 0); Where-Object { $_.pid -eq 900001 }; ConvertTo-Json -InputObject $rows -Compress',
    'CreateToolhelp32Snapshot(0x00000002, 0); creationTime=[double]Ticks(c); ConvertTo-Json -InputObject $rows -Compress',
    'CreateToolhelp32Snapshot(0x00000002, 0); value <= afterFirst; ConvertTo-Json -InputObject $rows -Compress',
  ];
  for (const script of incompatibleScripts) {
    const fixture = helperFixture();
    await assert.rejects(trustedPowerShellJson(script, HELPER_BUDGET_MS, { spawnHelper: fixture.spawnHelper }),
      error => error.message === 'process_helper_start_failed' && error.helperCloseConfirmed === true);
    assert.deepEqual(fixture.stats, { calls: 1, kills: 0, closes: 0, active: 0, rejectedByGate: 1 });
  }
});

test('Codex snapshot: malformed JSON and nonzero helper exits remain failed through the actual Windows public chain', async () => {
  if (process.platform === 'linux') { await assertRealLinuxInventory(); return; }
  if (process.platform !== 'win32') {
    await assert.rejects(processSnapshot(), { message: 'process_inventory_platform_unsupported' });
    return;
  }
  for (const [body, code, reason] of [['{', 0, 'process_helper_unreadable'], [JSON.stringify(rows), 1, 'process_helper_failed']]) {
    const fixture = helperFixture({ body, code });
    await assert.rejects(processSnapshot(HELPER_BUDGET_MS, { spawnHelper: fixture.spawnHelper }),
      error => error.message === reason && error.helperCloseConfirmed === true);
    assert.deepEqual(fixture.stats, { calls: 1, kills: 0, closes: 1, active: 0, rejectedByGate: 0 });
  }
});
