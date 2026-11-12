// The actual emitted producer runs with neutral metadata/Win32 DTO adapters.
// No Native, provider, task, physical inventory, termination or old data is used.
import assert from "node:assert/strict";
import childProcess from "node:child_process";
import path from "node:path";
import test from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";

const blindRoot = process.env.AP_BLIND_HARNESS_UNDER_TEST ? path.resolve(process.env.AP_BLIND_HARNESS_UNDER_TEST)
  : fileURLToPath(new URL("../../../tools/lightweight/blind/", import.meta.url));
const processes = await import(pathToFileURL(path.join(blindRoot, "codexProcess.mjs")).href);
const root = { pid: 900001, parentPid: 900000 }, child = { pid: 900002, parentPid: root.pid };
const grandchild = { pid: 900003, parentPid: child.pid }, unrelated = { pid: 700001, parentPid: 700000 };
const cutoff = "134378377152227784", old = "134378377152217784", newer = "134378377152237784";
type Metadata = { pid: number; parentPid: number };
type Sample = { a: Metadata[]; b: Metadata[]; births: { pid: number; creationTime: string }[] };
const sample = (a: Metadata[], b: Metadata[], births = a.map(row => ({ pid: row.pid, creationTime: old }))): Sample => ({ a, b, births });
const ended = sample([], []), stable = sample([root, unrelated], [root, unrelated]);
const exit = sample([root, unrelated], [unrelated]);

async function producer(samples: Sample[], known: number[] = []) {
  let helperCalls = 0, output = Buffer.alloc(0), stderr = Buffer.alloc(0);
  const spawnHelper = (executable: string, args: string[], options: childProcess.SpawnOptions) => {
    helperCalls++;
    const original = args[4];
    assert.equal(executable, "powershell.exe");
    const begin = original.indexOf("function Convert-ProcessFileTime("), end = original.indexOf("$hintPids =", begin);
    assert.ok(begin > 0 && end > begin);
    let functions = original.slice(begin, end);
    const metadataBegin = functions.indexOf("function Get-ProcessMetadata {"), metadataEnd = functions.indexOf("function ", metadataBegin + 10);
    assert.ok(metadataBegin > 0 && metadataEnd > metadataBegin);
    functions = functions.slice(0, metadataBegin) + "function Get-ProcessMetadata { throw 'NEUTRAL_METADATA_ADAPTER_NOT_SET' }\n" + functions.slice(metadataEnd);
    const replacements = [
      ["[ApOwnedCodexProcess]::GetSystemTimePreciseAsFileTime([ref]$clock)", "Set-TestFileTime ([ref]$clock) $case.cutoff"],
      ["[ApCheckedProcessCall]::OpenProcess(0x00001000,$false,[uint32]$row.pid,[ref]$nativeError)", "(Open-TestProcess ([uint32]$row.pid) ([ref]$nativeError))"],
      ["[ApCheckedProcessCall]::GetProcessTimes($handle,[ref]$c,[ref]$e,[ref]$k,[ref]$u,[ref]$nativeError)", "(Read-TestProcessTimes ([ref]$c) ([ref]$nativeError))"],
      ["[ApCheckedProcessCall]::CloseHandle($handle,[ref]$nativeError)", "(Close-TestProcess ([ref]$nativeError))"],
    ];
    for (const [before, after] of replacements) {
      const count = functions.split(before).length - 1;
      assert.equal(count, 1);
      functions = functions.split(before).join(after);
    }
    const encoded = Buffer.from(JSON.stringify({ samples, cutoff })).toString("base64");
    const synthetic = `$ErrorActionPreference='Stop';[Console]::OutputEncoding=[System.Text.UTF8Encoding]::new($false)\n`
      + `$assembly=[AppDomain]::CurrentDomain.DefineDynamicAssembly([Reflection.AssemblyName]::new('NeutralFileTime'),[Reflection.Emit.AssemblyBuilderAccess]::Run);$module=$assembly.DefineDynamicModule('NeutralFileTime');$builder=$module.DefineType('NeutralFileTime',[Reflection.TypeAttributes]'Public,Sealed,SequentialLayout,BeforeFieldInit',[ValueType]);foreach($field in @('Low','High')){[void]$builder.DefineField($field,[uint32],[Reflection.FieldAttributes]::Public)};$fileTimeType=$builder.CreateType()\n`
      + functions + `\n$case=[Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('${encoded}'))|ConvertFrom-Json\n`
      + `$script:metadataCalls=0;$script:openCalls=0;$script:closeCalls=0;$script:active=0;$script:currentPid=0;$script:sampleIndex=0\n`
      + `function Set-TestFileTime([ref]$target,[string]$value){$number=[uint64]::Parse($value);$target.Value.Low=[uint32]($number -band [uint64]4294967295);$target.Value.High=[uint32]($number -shr 32)}\n`
      + `function Get-ProcessMetadata{$script:sampleIndex=[int][Math]::Floor($script:metadataCalls/2);if($script:sampleIndex -ge $case.samples.Count){throw 'unexpected_extra_sample'};$frame=$case.samples[$script:sampleIndex];$side=if($script:metadataCalls%2 -eq 0){'a'}else{'b'};$script:metadataCalls++;return $frame.$side}\n`
      + `function Open-TestProcess([uint32]$procId,[ref]$error){$script:openCalls++;$script:currentPid=$procId;$found=@($case.samples[$script:sampleIndex].births|ForEach-Object{if([uint32]$_.pid -eq $procId){$_}});if($found.Count -eq 0){$error.Value=5;return [IntPtr]::Zero};$script:active++;$error.Value=0;return [IntPtr]::new(1)}\n`
      + `function Read-TestProcessTimes([ref]$created,[ref]$error){$found=@($case.samples[$script:sampleIndex].births|ForEach-Object{if([uint32]$_.pid -eq $script:currentPid){$_}});Set-TestFileTime $created $found[0].creationTime;$error.Value=0;return $true}\n`
      + `function Close-TestProcess([ref]$error){$script:closeCalls++;$script:active--;$error.Value=0;return $true}\n`
      + `$refused=$false;$reason=$null;$rows=@();try{$rows=@(Get-ProcessSnapshot ([uint32[]]@(${[root.pid, ...known].join(",")})))}catch{$refused=$true;$reason=$_.Exception.Message};ConvertTo-Json -InputObject @{rows=@($rows);refused=$refused;reason=$reason;metadataCalls=$script:metadataCalls;openCalls=$script:openCalls;closeCalls=$script:closeCalls;active=$script:active} -Compress -Depth 8\n`;
    assert.ok(synthetic.length + 512 < 32767, "the neutral producer remains within the Windows argv limit");
    assert.doesNotMatch(synthetic, /::(?:GetProcessTimes|TerminateProcess|CreateToolhelp32Snapshot|Process32FirstW|Process32NextW|GetSystemTimePreciseAsFileTime)\(/,
      "no raw physical process operation survives the neutral adapter");
    const helper = childProcess.spawn(executable, [...args.slice(0, 4), synthetic], { ...options, stdio: ["ignore", "pipe", "pipe"] });
    helper.stdout!.on("data", chunk => { output = Buffer.concat([output, chunk]); });
    helper.stderr!.on("data", chunk => { stderr = Buffer.concat([stderr, chunk]); });
    return helper;
  };
  const actual = await processes.processSnapshot(10000, { spawnHelper, expectedRootPid: root.pid, knownOwnedPids: known });
  assert.equal(helperCalls, 1, "one physical helper and its original 10s budget, including any resample");
  assert.equal(stderr.length, 0, stderr.toString());
  assert.deepEqual(actual, JSON.parse(output.toString()));
  assert.equal(actual.active, 0); assert.equal(actual.closeCalls, actual.openCalls - samples.slice(0, actual.metadataCalls / 2).reduce((missing, frame) =>
    missing + frame.a.filter(row => !frame.births.some(birth => birth.pid === row.pid)).length, 0));
  return actual as { rows: (Metadata & { creationTime: string })[]; refused: boolean; reason: string | null; metadataCalls: number };
}

test("Codex producer exit inventory: known-owned exit gets one fresh strict pair; uncertainty and new descendants remain refused", async t => {
  if (process.platform !== "win32") { assert.equal(typeof processes.processSnapshot, "function"); return; }
  const cases: { name: string; samples: Sample[]; known?: number[]; accepted: boolean; calls: number; selected?: number[] }[] = [
    { name: "baseline-stable", samples: [stable], accepted: true, calls: 2, selected: [unrelated.pid, root.pid] },
    { name: "root-exits-between-A-and-B", samples: [exit, ended], accepted: true, calls: 4, selected: [] },
    { name: "known-child-exits-with-root", samples: [sample([root, child], []), ended], known: [child.pid], accepted: true, calls: 4, selected: [] },
    { name: "known-root-exits-known-child-survives", samples: [sample([root, child], [child]), sample([child], [child])], known: [child.pid], accepted: true, calls: 4, selected: [child.pid] },
    { name: "new-child-first-discovered-during-root-exit", samples: [sample([root, child], [child]), ended], accepted: false, calls: 2 },
    { name: "unknown-child-dies-and-orphan-survives", samples: [sample([root, child], [grandchild]), sample([grandchild], [grandchild])], accepted: false, calls: 2 },
    { name: "new-child-arrives-in-B", samples: [sample([root], [root, child]), ended], accepted: false, calls: 2 },
    { name: "live-root-birth-unreadable", samples: [sample([root], [root], [])], accepted: false, calls: 2 },
    { name: "exited-root-birth-unreadable", samples: [sample([root], [], []), ended], accepted: true, calls: 4, selected: [] },
    { name: "known-child-exits-before-birth-while-root-stays-live", samples: [sample([root, child], [root], [{ pid: root.pid, creationTime: old }]), sample([root], [root])], known: [child.pid], accepted: true, calls: 4, selected: [root.pid] },
    { name: "known-root-and-child-exit-before-birth", samples: [sample([root, child], [], []), ended], known: [child.pid], accepted: true, calls: 4, selected: [] },
    { name: "known-child-only-in-B-while-root-exits", samples: [sample([root], [child]), ended], known: [child.pid], accepted: false, calls: 2 },
    { name: "surviving-known-child-late-birth-is-still-refused", samples: [sample([root, child], [child], [{ pid: root.pid, creationTime: old }, { pid: child.pid, creationTime: newer }]), ended], known: [child.pid], accepted: false, calls: 2 },
    { name: "missing-birth-known-parent-does-not-hide-unknown-orphan", samples: [sample([root, child], [grandchild], [{ pid: root.pid, creationTime: old }]), sample([grandchild], [grandchild])], known: [child.pid], accepted: false, calls: 2 },
    { name: "fresh-second-pair-still-needs-current-birth", samples: [sample([root], [], []), sample([root], [root], [])], accepted: false, calls: 4 },
    { name: "exited-root-reused-after-A", samples: [sample([root], [], [{ pid: root.pid, creationTime: newer }]), ended], accepted: false, calls: 2 },
    { name: "surviving-known-child-parent-changed", samples: [sample([root, child], [{ ...child, parentPid: unrelated.pid }]), ended], known: [child.pid], accepted: false, calls: 2 },
    { name: "second-pair-still-churns", samples: [exit, exit], accepted: false, calls: 4 },
    { name: "second-pair-unreadable-live-child", samples: [exit, sample([child], [child], [])], accepted: false, calls: 4 },
    { name: "malformed-unrelated-tail-is-not-partial", samples: [sample([root, unrelated], [unrelated, unrelated]), ended], accepted: false, calls: 2 },
  ];
  for (const entry of cases) await t.test(entry.name, async () => {
    const actual = await producer(entry.samples, entry.known);
    assert.equal(actual.refused, !entry.accepted, JSON.stringify(actual));
    assert.equal(actual.metadataCalls, entry.calls, "only the explicitly recognized first-pair exit may resample");
    assert.deepEqual(actual.rows.map(row => row.pid).sort((a, b) => a - b), entry.selected ?? []);
    if (!entry.accepted) assert.equal(actual.reason, "process_inventory_unreadable");
    for (const row of actual.rows) assert.equal(row.creationTime, old, "kernel FILETIME remains an exact decimal string");
  });
});
