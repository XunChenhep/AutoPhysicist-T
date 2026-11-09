// Neutral ownership/cleanup regressions. No Native, provider, research task or
// historical data is used. Bounded PowerShell checks pure DTO binding/selection
// and emitted ABI, plus one read-only PID0/LastError check; no physical kill.
// Lifecycle helpers in the other groups are explicit EventEmitter models.
import assert from "node:assert/strict";
import childProcess from "node:child_process";
import { EventEmitter } from "node:events";
import { syncBuiltinESMExports } from "node:module";
import path from "node:path";
import test, { type TestContext } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";

const blindRoot = process.env.AP_BLIND_HARNESS_UNDER_TEST ? path.resolve(process.env.AP_BLIND_HARNESS_UNDER_TEST)
  : fileURLToPath(new URL("../../../tools/lightweight/blind/", import.meta.url));
const processes = await import(pathToFileURL(path.join(blindRoot, "codexProcess.mjs")).href);

const row = (pid: number, parentPid: number, creationTime: string) => ({ pid, parentPid, creationTime });
const birth = () => (BigInt(Date.now() + 11644473600000) * 10000n + 1000000000n).toString();

function assertErrorWrapperIl(wrapper: { il: string; rawToken: number; cacheToken: number; parameters: { type: string }[] }) {
  const bytes = Buffer.from(wrapper.il, "base64"); let at = 0;
  const op = (value: number) => assert.equal(bytes[at++], value);
  const argument = (index: number) => { op(0xfe); op(0x09); assert.equal(bytes.readUInt16LE(at), index); at += 2; };
  const local = (store: boolean) => {
    if (bytes[at] === (store ? 0x0a : 0x06)) { at++; return; }
    op(0xfe); op(store ? 0x0e : 0x0c); assert.equal(bytes.readUInt16LE(at), 0); at += 2;
  };
  const call = (token: number) => { op(0x28); assert.equal(bytes.readUInt32LE(at), token); at += 4; };
  const count = wrapper.parameters.length - 1;
  for (let index = 0; index < count; index++) argument(index);
  call(wrapper.rawToken); local(true); argument(count); call(wrapper.cacheToken);
  op(0x54); local(false); op(0x2a);
  assert.equal(at, bytes.length, "raw call then cache has no intervening PS, reflection, extra interop or trailing instructions");
}

test("Codex Toolhelp binding: mandatory exact pre-A birth bound and A-union-B ancestry reject related uncertainty without rejecting unrelated churn", async () => {
  if (process.platform !== "win32") {
    assert.equal(typeof processes.processSnapshot, "function");
    return;
  }
  const root = { pid: 900001, parentPid: 900000 }, child = { pid: 900002, parentPid: root.pid };
  const orphan = { pid: 900003, parentPid: child.pid }, unrelated = { pid: 700001, parentPid: 700000 };
  const cutoff = "18446744073709551610", old = "18446744073709551609", newer = "18446744073709551611";
  const times = (rows: { pid: number }[], value = old) => rows.map(r => ({ pid: r.pid, creationTime: value }));
  const malformedTailValues = [
    { label: "string", value: "700001" },
    { label: "boolean", value: false },
    { label: "fraction", value: 700001.5 },
    { label: "overflow", value: 4294967296 },
    { label: "null", value: null },
  ];
  type TailMutation = { label: string; side: "a" | "b"; field: "pid" | "parentPid" | "duplicate" | "row"; variant: string; value: string | number | boolean | null };
  const tailMutations: TailMutation[] = [
    { label: "B-unrelated-duplicate-tail-never-partial", side: "b", field: "duplicate", variant: "", value: null },
    ...(["a", "b"] as const).flatMap(side => (["pid", "parentPid"] as const).flatMap(field => malformedTailValues.map(({ label, value }) => ({
      label: `${side.toUpperCase()}-unrelated-tail-${field}-${label}-never-partial`, side, field, variant: label, value,
    })))),
    ...(["a", "b"] as const).map(side => ({ label: `${side.toUpperCase()}-unrelated-null-tail-never-partial`, side, field: "row" as const, variant: "", value: null })),
  ];
  const cases = [
    { label: "stable-full-inventory", a: [root, child, unrelated], b: [root, child, unrelated], births: times([root, child, unrelated]), expected: [700001, 900001, 900002] },
    { label: "cutoff-equality-exact-unsigned", a: [root], b: [root], births: times([root], cutoff), expected: [root.pid] },
    { label: "same-pid-same-parent-reused-after-A", a: [root], b: [root], births: times([root], newer), refused: true },
    { label: "related-protected-root", a: [root], b: [root], births: [], refused: true },
    { label: "related-protected-child", a: [root, child], b: [root, child], births: times([root]), refused: true },
    { label: "A-only-child", a: [root, child], b: [root], births: times([root, child]), refused: true },
    { label: "B-only-child", a: [root], b: [root, child], births: times([root]), refused: true },
    { label: "changed-parent-related-in-A", a: [root, child], b: [root, { ...child, parentPid: 700000 }], births: times([root, child]), refused: true },
    { label: "changed-parent-related-in-B", a: [root, { ...child, parentPid: 700000 }], b: [root, child], births: times([root, child]), refused: true },
    { label: "A-only-intermediate-B-only-grandchild", a: [root, child], b: [root, orphan], births: times([root, child]), refused: true },
    { label: "expected-root-only-in-B", a: [], b: [root], births: [], refused: true },
    { label: "missing-root-unreadable-orphan", a: [child], b: [child], births: [], refused: true },
    { label: "remembered-child-seed-unreadable", a: [orphan], b: [orphan], births: [], seeds: [child.pid], refused: true },
    { label: "missing-root-stable-orphan-stays-visible", a: [child], b: [child], births: times([child]), expected: [child.pid] },
    { label: "unrelated-protected-allowed", a: [root, unrelated], b: [root, unrelated], births: times([root]), expected: [root.pid] },
    { label: "unrelated-one-sided-churn-allowed", a: [root, unrelated], b: [root, { ...unrelated, pid: 700002 }], births: times([root]), expected: [root.pid] },
    { label: "unrelated-new-birth-allowed", a: [root, unrelated], b: [root, unrelated], births: [...times([root]), ...times([unrelated], newer)], expected: [root.pid] },
    { label: "duplicate-metadata-never-partial", a: [root, unrelated, unrelated], b: [root], births: times([root]), refused: true },
    { label: "duplicate-birth-never-partial", a: [root], b: [root], births: [...times([root]), ...times([root])], refused: true },
    { label: "nondecimal-birth-never-partial", a: [root], b: [root], births: times([root], "13broken"), refused: true },
    { label: "overflow-birth-never-partial", a: [root], b: [root], births: times([root], "18446744073709551616"), refused: true },
    ...tailMutations.map(mutation => {
      const changed = mutation.field === "duplicate" ? [root, child, unrelated, unrelated]
        : mutation.field === "row" ? [root, child, null] : [root, child, { ...unrelated, [mutation.field]: mutation.value }];
      return { label: mutation.label, a: mutation.side === "a" ? changed : [root, child, unrelated],
        b: mutation.side === "b" ? changed : [root, child, unrelated], births: times([root, child, unrelated]), refused: true };
    }),
  ].map(c => ({ ...c, seeds: "seeds" in c ? c.seeds : [root.pid], cutoff }));
  assert.equal(cases.length, 44); assert.equal(tailMutations.length, 23);
  let helperCalls = 0, output = Buffer.alloc(0);
  const spawnHelper = (executable: string, args: string[], options: childProcess.SpawnOptions) => {
    helperCalls++;
    try {
    const original = args[4];
    assert.equal(executable, "powershell.exe");
    assert.match(original, /DefineDynamicAssembly\([^\n]*AssemblyBuilderAccess\]::Run\)/);
    assert.match(original, /Public,Sealed,SequentialLayout,UnicodeClass,BeforeFieldInit/);
    assert.match(original, /DefineField\('th32DefaultHeapID', \[UIntPtr\]/);
    assert.match(original, /MarshalAsAttribute\]\.GetField\('SizeConst'\)\)[^\n]*260/);
    assert.match(original, /GetMethod\('SizeOf',\[type\[\]\]@\(\[type\]\)\)/);
    assert.match(original, /\$entrySize = \[uint32\]\$sizeOfTypeMethod.Invoke\(\$null,\[object\[\]\]@\(\$entryType\)\)/);
    assert.match(original, /\$entry.dwSize = \$entrySize/);
    assert.match(original, /Define-ProcessImport 'Process32FirstW'/); assert.match(original, /Define-ProcessImport 'Process32NextW'/);
    assert.match(original, /\$handle -eq \[IntPtr\]::new\(-1\)/);
    assert.equal((original.match(/\$nativeError -ne 18/g) ?? []).length, 2);
    assert.match(original, /finally \{[\s\S]*CloseHandle\(\$handle,\[ref\]\$nativeError\)[\s\S]*if \(-not \$closed\) \{ throw 'process_inventory_unreadable' \}/);
    assert.match(original, /BitConverter\]::ToUInt64\(\$bytes,0\)/);
    assert.match(original, /\[uint64\]::TryParse\(\$birth.creationTime,\[System.Globalization.NumberStyles\]::None/);
    assert.match(original, /\$times\[\$procId\]\.CompareTo\(\$beforeFirst\) -le 0/);
    assert.match(original, /GetSystemTimePreciseAsFileTime\(\[ref\]\$clock\)[\s\S]*\$beforeFirst = Convert-ProcessFileTime \$clock[\s\S]*\$first = @\(Get-ProcessMetadata\)/);
    assert.match(original, /\$second = @\(Get-ProcessMetadata\)[\s\S]*Bind-ProcessMetadata \$first \$second \$births.ToArray\(\) \$beforeFirst \$seeds/);
    const bindBegin = original.indexOf("function Bind-ProcessMetadata("), snapshotBegin = original.indexOf("function Get-ProcessSnapshot(", bindBegin);
    assert.ok(bindBegin > 0 && snapshotBegin > bindBegin);
    const binding = original.slice(bindBegin, snapshotBegin);
    assert.match(binding, /^function Bind-ProcessMetadata[^\n]*\{\s*\$a = Index-ProcessMetadata \$first; \$b = Index-ProcessMetadata \$second/,
      "both complete metadata tables are validated before stable/ownership selection, not just related rows");
    assert.equal((binding.match(/Index-ProcessMetadata/g) ?? []).length, 2);
    const snapshotEnd = original.indexOf("$hintPids =", snapshotBegin);
    assert.ok(snapshotEnd > snapshotBegin);
    const snapshotBody = original.slice(snapshotBegin, snapshotEnd);
    assert.equal((snapshotBody.match(/\breturn\b/g) ?? []).length, 1, "no early unvalidated inventory return precedes Bind");
    assert.match(snapshotBody, /return Bind-ProcessMetadata \$first \$second \$births.ToArray\(\) \$beforeFirst \$seeds\s*\}/);
    assert.doesNotMatch(original, /Add-Type|CSharpCodeProvider|RunAndSave|Get-CimInstance|GetProcessById|CreationDate|\.szExeFile|DateTime/);
    const begin = original.indexOf("$assembly ="), end = original.indexOf("$hintPids =", begin);
    assert.ok(begin > 0 && end > begin);
    const nativeTypes = original.slice(begin, end);
    // Keep the original 21 DTO payloads byte-exact; expand only the new tail
    // mutations inside this same pure Bind helper to stay below Windows argv limits.
    const encoded = Buffer.from(JSON.stringify(cases.slice(0, 21))).toString("base64");
    const encodedTails = Buffer.from(JSON.stringify(tailMutations.map(m => [m.side, m.field, m.variant, m.value]))).toString("base64");
    const synthetic = `$ErrorActionPreference='Stop';[Console]::OutputEncoding=[System.Text.UTF8Encoding]::new($false)\n${nativeTypes}\n`
      + `$cases=[System.Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('${encoded}'))|ConvertFrom-Json\n`
      + `$base=$cases[0];$tails=[System.Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('${encodedTails}'))|ConvertFrom-Json\n`
      + `foreach($tail in $tails){$side=$tail[0];$field=$tail[1];$variant=$tail[2];$r=$base.a[0];$c=$base.a[1];$u=$base.a[2]\n`
      + `if($field -eq 'duplicate'){$changed=@($r,$c,$u,$u);$label='B-unrelated-duplicate-tail-never-partial'}\n`
      + `elseif($field -eq 'row'){$changed=@($r,$c,$null);$label=$side.ToUpperInvariant()+'-unrelated-null-tail-never-partial'}\n`
      + `else{$bad=@{pid=$u.pid;parentPid=$u.parentPid};$bad[$field]=$tail[3];$changed=@($r,$c,$bad);$label=$side.ToUpperInvariant()+'-unrelated-tail-'+$field+'-'+$variant+'-never-partial'}\n`
      + `$extra=@{label=$label;a=@($base.a);b=@($base.b);births=@($base.births);seeds=@($base.seeds);cutoff=$base.cutoff};$extra[$side]=$changed;$cases+=,$extra}\n`
      + `$observed=@($cases|ForEach-Object {$case=$_;$refused=$false;$bound=@();try {$bound=@(Bind-ProcessMetadata @($case.a) @($case.b) @($case.births) ([uint64]::Parse($case.cutoff)) ([uint32[]]$case.seeds))} catch {$refused=$true};@{label=$case.label;refused=$refused;selected=@($bound|ForEach-Object {[uint32]$_.pid}|Sort-Object);births=@($bound|ForEach-Object {$_.creationTime})}})\n`
      + `$imports=@($nativeType.GetMethods([System.Reflection.BindingFlags]'Public,Static,DeclaredOnly')|ForEach-Object {$method=$_;$a=$method.GetCustomAttributes([System.Runtime.InteropServices.DllImportAttribute],$false)[0];$rm=@($method.ReturnParameter.GetCustomAttributes([System.Runtime.InteropServices.MarshalAsAttribute],$false));@{name=$method.Name;entry=$a.EntryPoint;exact=$a.ExactSpelling;lastError=$a.SetLastError;calling=$a.CallingConvention.ToString();charset=$a.CharSet.ToString();preserve=($method.GetMethodImplementationFlags() -band [System.Reflection.MethodImplAttributes]::PreserveSig) -ne 0;returnType=$method.ReturnType.FullName;returnMarshal=@($rm|ForEach-Object {$_.Value.ToString()});parameters=@($method.GetParameters()|ForEach-Object {@{type=$_.ParameterType.FullName;isOut=$_.IsOut;isIn=$_.IsIn;marshal=@($_.GetCustomAttributes([System.Runtime.InteropServices.MarshalAsAttribute],$false)|ForEach-Object {$_.Value.ToString()})}})}})\n`
      + `$wrappers=@($checkedType.GetMethods([System.Reflection.BindingFlags]'Public,Static,DeclaredOnly')|ForEach-Object {$method=$_;$raw=$nativeType.GetMethod($method.Name);$body=$method.GetMethodBody();@{name=$method.Name;pinvoke=($method.Attributes -band [System.Reflection.MethodAttributes]::PinvokeImpl) -ne 0;importCount=@($method.GetCustomAttributes([System.Runtime.InteropServices.DllImportAttribute],$false)).Count;returnType=$method.ReturnType.FullName;locals=@($body.LocalVariables|ForEach-Object {$_.LocalType.FullName});parameters=@($method.GetParameters()|ForEach-Object {@{type=$_.ParameterType.FullName;isOut=$_.IsOut}});il=[Convert]::ToBase64String($body.GetILAsByteArray());rawToken=$raw.MetadataToken;cacheToken=$module.GetMethodToken($getErrorMethod).Token}})\n`
      + `$fieldMarshal=$entryType.GetField('szExeFile').GetCustomAttributes([System.Runtime.InteropServices.MarshalAsAttribute],$false)[0];$exact=[Activator]::CreateInstance($fileTimeType);$exact.Low=[uint32]::MaxValue;$exact.High=[uint32]::MaxValue;$maxFileTime=(Convert-ProcessFileTime $exact).ToString([System.Globalization.CultureInfo]::InvariantCulture)\n`
      + `[int]$idleError=0;$idle=[ApCheckedProcessCall]::OpenProcess(0x00001000,$false,0,[ref]$idleError);if($idle -ne [IntPtr]::Zero){[void][ApCheckedProcessCall]::CloseHandle($idle,[ref]$idleError);throw 'unexpected_idle_handle'}\n`
      + `$offsetOfTypeMethod=[System.Runtime.InteropServices.Marshal].GetMethod('OffsetOf',[type[]]@([type],[string]));$parentOffset=$offsetOfTypeMethod.Invoke($null,[object[]]@($entryType,'th32ParentProcessID')).ToInt32()\n`
      + `ConvertTo-Json -InputObject @{rows=@();observed=$observed;imports=$imports;wrappers=$wrappers;dynamic=$nativeType.Assembly.IsDynamic;size=$entrySize;fileTimeSize=$fileTimeSize;pointer=[IntPtr]::Size;parentOffset=$parentOffset;sizeMethodGeneric=$sizeOfTypeMethod.IsGenericMethod;sizeParameters=@($sizeOfTypeMethod.GetParameters()|ForEach-Object {$_.ParameterType.FullName});sizeReturn=$sizeOfTypeMethod.ReturnType.FullName;offsetMethodGeneric=$offsetOfTypeMethod.IsGenericMethod;offsetParameters=@($offsetOfTypeMethod.GetParameters()|ForEach-Object {$_.ParameterType.FullName});offsetReturn=$offsetOfTypeMethod.ReturnType.FullName;nameMarshal=$fieldMarshal.Value.ToString();nameSize=$fieldMarshal.SizeConst;charSet=$entryType.StructLayoutAttribute.CharSet.ToString();maxFileTime=$maxFileTime;idleNull=$idle -eq [IntPtr]::Zero;idleError=$idleError} -Depth 12 -Compress\n`;
    assert.ok(synthetic.length + 512 < 32767, "the single existing synthetic helper fixture must fit the Windows command line");
    assert.doesNotMatch(synthetic.slice(nativeTypes.length + synthetic.indexOf(nativeTypes)), /Get-ProcessMetadata|Get-ProcessSnapshot|::(?:GetProcessTimes|TerminateProcess|CreateToolhelp32Snapshot|Process32FirstW|Process32NextW|GetSystemTimePreciseAsFileTime)\(/,
      "only pure production Bind, reflection and the one read-only PID0 error check execute; no process inventory or termination");
    const helper = childProcess.spawn(executable, [...args.slice(0, 4), synthetic], { ...options, stdio: ["ignore", "pipe", "pipe"] });
    helper.stdout!.on("data", chunk => { output = Buffer.concat([output, chunk]); });
    helper.stderr!.on("data", chunk => { console.error(`SYNTHETIC_BIND_ONLY: ${chunk.toString()}`); });
    return helper;
    } catch (error) {
      console.error("NEUTRAL_ABI_SPAWN_GATE: " + (error instanceof Error ? error.stack : String(error)));
      throw error;
    }
  };
  const returned = await processes.processSnapshot(10000, { spawnHelper, expectedRootPid: root.pid });
  assert.equal(helperCalls, 1);
  const actual = JSON.parse(output.toString("utf8"));
  console.error("neutral ABI import and wrapper evidence: " + JSON.stringify(actual));
  assert.deepEqual(returned, actual, "the explicit synthetic spawn seam returns its diagnostic DTO unchanged");
  assert.deepEqual(actual.rows, []);
  assert.equal(actual.size, actual.pointer === 8 ? 568 : 556, "documented Unicode PROCESSENTRY32W layout uses the host pointer width");
  assert.equal(actual.parentOffset, actual.pointer === 8 ? 32 : 24);
  assert.equal(actual.fileTimeSize, 8);
  assert.equal(actual.sizeMethodGeneric, false); assert.deepEqual(actual.sizeParameters, ["System.Type"]); assert.equal(actual.sizeReturn, "System.Int32");
  assert.equal(actual.offsetMethodGeneric, false); assert.deepEqual(actual.offsetParameters, ["System.Type", "System.String"]); assert.equal(actual.offsetReturn, "System.IntPtr");
  assert.equal(actual.dynamic, true); assert.equal(actual.nameMarshal, "ByValTStr"); assert.equal(actual.nameSize, 260); assert.equal(actual.charSet, "Unicode");
  assert.equal(actual.maxFileTime, "18446744073709551615");
  assert.equal(actual.idleNull, true); assert.equal(actual.idleError, 87, "emitted SetLastError immediately preserves documented PID0 failure");
  assert.equal(actual.imports.length, 8);
  for (const method of actual.imports) {
    assert.equal(method.entry, method.name); assert.equal(method.exact, true); assert.equal(method.calling, "Winapi");
    assert.equal(method.charset, "Unicode"); assert.equal(method.preserve, true);
    assert.equal(method.lastError, method.name !== "GetSystemTimePreciseAsFileTime");
    if (method.returnType === "System.Boolean") assert.deepEqual(method.returnMarshal, ["Bool"]);
  }
  const method = (name: string) => actual.imports.find((entry: { name: string }) => entry.name === name);
  assert.deepEqual(method("OpenProcess").parameters.map((p: { type: string }) => p.type), ["System.UInt32", "System.Boolean", "System.UInt32"]);
  assert.deepEqual(method("OpenProcess").parameters[1].marshal, ["Bool"]);
  assert.equal(method("CreateToolhelp32Snapshot").returnType, "System.IntPtr");
  for (const name of ["Process32FirstW", "Process32NextW"]) {
    assert.equal(method(name).parameters[1].type, "ApProcessEntry32W&");
    assert.equal(method(name).parameters[1].isIn, true); assert.equal(method(name).parameters[1].isOut, true);
  }
  for (const parameter of method("GetProcessTimes").parameters.slice(1)) { assert.equal(parameter.type, "ApProcessFileTime&"); assert.equal(parameter.isOut, true); }
  assert.equal(method("GetSystemTimePreciseAsFileTime").parameters[0].type, "ApProcessFileTime&");
  assert.equal(actual.wrappers.length, 7);
  for (const wrapper of actual.wrappers) {
    const raw = method(wrapper.name);
    assert.equal(raw.lastError, true); assert.equal(wrapper.pinvoke, false); assert.equal(wrapper.importCount, 0);
    assert.equal(wrapper.returnType, raw.returnType); assert.deepEqual(wrapper.locals, [raw.returnType]);
    assert.deepEqual(wrapper.parameters.slice(0, -1).map((p: { type: string }) => p.type), raw.parameters.map((p: { type: string }) => p.type));
    assert.equal(wrapper.parameters.at(-1).type, "System.Int32&"); assert.equal(wrapper.parameters.at(-1).isOut, true);
    assertErrorWrapperIl(wrapper);
  }
  assert.deepEqual(actual.observed.map((entry: { label: string; refused: boolean; selected: number[] }) => [entry.label, entry.refused, entry.selected]),
    cases.map(c => [c.label, "refused" in c ? c.refused : false, "expected" in c ? c.expected : []]));
  assert.deepEqual(actual.observed[1].births, [cutoff], "unsigned FILETIME above Int64 and Number.MAX_SAFE_INTEGER stays exact");
});

test("Codex combined stop: fresh full-inventory selector discovers late children, rejects PID reuse, and never adopts an orphan by cached parent", async () => {
  const root = row(900001, 900000, birth()), child = row(900002, root.pid, (BigInt(root.creationTime) + 1n).toString());
  const late = row(900003, child.pid, (BigInt(child.creationTime) + 1n).toString());
  const unrelated = row(900004, 700000, (BigInt(root.creationTime) + 1n).toString());
  const older = row(900005, root.pid, (BigInt(root.creationTime) - 1n).toString());
  const cases = [
    { label: "late-child-and-grandchild", seeds: [root], rows: [root, child, late, unrelated, older], expected: [late.pid, child.pid, root.pid] },
    { label: "reused-root-pid", seeds: [root], rows: [{ ...root, creationTime: (BigInt(root.creationTime) + 10n).toString() }, child], expected: [] },
    { label: "old-root-gone-new-orphan", seeds: [root], rows: [child], expected: [] },
    { label: "remembered-child-still-real", seeds: [root, child], rows: [child, late, unrelated], expected: [late.pid, child.pid] },
    { label: "parent-identity-changed", seeds: [root], rows: [{ ...root, parentPid: 700000 }], expected: [] },
  ];
  if (process.platform !== "win32") {
    await assert.rejects(processes.scanAndTerminateVerifiedProcesses(root, [], 5000), { message: "process_termination_platform_unsupported" });
    assert.deepEqual(processes.ownedProcessTree(root, cases[0].rows).owned.map((r: { pid: number }) => r.pid), cases[0].expected);
    assert.deepEqual(processes.ownedProcessTree(root, [child]).unverified, [child]);
    return;
  }
  let output = Buffer.alloc(0), helperCalls = 0;
  const spawnHelper = (executable: string, args: string[], options: childProcess.SpawnOptions) => {
    helperCalls++;
    assert.equal(executable, "powershell.exe");
    const original = args[4];
    assert.match(original, /CreateToolhelp32Snapshot\(0x00000002,0,\[ref\]\$nativeError\)/);
    assert.doesNotMatch(original, /\s-(?:Filter|Query|KeyOnly|Shallow)\b|Where-Object/);
    assert.doesNotMatch(original, /Get-CimInstance|GetProcessById|CreationDate|\.szExeFile/);
    assert.match(original, /GetSystemTimePreciseAsFileTime\(\[ref\]\$clock\)[\s\S]*\$first = @\(Get-ProcessMetadata\)/);
    assert.match(original, /\$times\[\$procId\]\.CompareTo\(\$beforeFirst\) -le 0/);
    assert.match(original, /GetProcessTimes\(\$h,[\s\S]*TerminateProcess\(\$h, 1,\[ref\]\$nativeError\)/);
    const begin = original.indexOf("function Test-InventoryInteger"), end = original.indexOf("$results = @(", begin);
    assert.ok(begin > 0 && end > begin, "use the actual production selector, not a separate JS imitation");
    const selection = original.slice(begin, end);
    const invalidCases = [
      { label: "duplicate-pid", rows: [root, { ...root, creationTime: (BigInt(root.creationTime) + 1n).toString() }] },
      { label: "zero-pid", rows: [{ ...root, pid: 0 }] },
      { label: "fraction-pid", rows: [{ ...root, pid: root.pid + 0.5 }] },
      { label: "string-pid", rows: [{ ...root, pid: String(root.pid) }] },
      { label: "boolean-pid", rows: [{ ...root, pid: true }] },
      { label: "negative-parent", rows: [{ ...root, parentPid: -1 }] },
      { label: "nondecimal-birth", rows: [{ ...root, creationTime: "134broken" }] },
      { label: "numeric-birth", rows: [{ ...root, creationTime: 123 }] },
    ].map(c => ({ ...c, seeds: [root], expected: [] }));
    const allCases = [...cases, ...invalidCases];
    const encoded = Buffer.from(JSON.stringify(allCases)).toString("base64");
    const synthetic = `$ErrorActionPreference='Stop';[Console]::OutputEncoding=[System.Text.UTF8Encoding]::new($false)\n`
      + `$cases=[System.Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('${encoded}'))|ConvertFrom-Json\n`
      + `$observed=@($cases|ForEach-Object { $case=$_; $rows=@($case.rows); $seeds=@($case.seeds);$targets=@();$refused=$false;try {\n${selection}\n} catch {$refused=$true}\n`
      + `@{label=$case.label; selected=@($targets|ForEach-Object {[int]$_.pid});refused=$refused} })\n`
      + `ConvertTo-Json -InputObject @{rows=@($cases[0].rows);results=@();observed=$observed} -Depth 8 -Compress\n`;
    assert.doesNotMatch(synthetic, /Get-CimInstance|GetProcessById|TerminateProcess|OpenProcess|Add-Type/,
      "only synthetic DTO selection may run; no inventory or physical termination");
    const helper = childProcess.spawn(executable, [...args.slice(0, 4), synthetic], { ...options, stdio: ["ignore", "pipe", "pipe"] });
    helper.stdout!.on("data", chunk => { output = Buffer.concat([output, chunk]); });
    helper.stderr!.on("data", chunk => { console.error(`SYNTHETIC_SELECTOR_ONLY: ${chunk.toString()}`); });
    return helper;
  };
  const actual = await processes.scanAndTerminateVerifiedProcesses(root, [], 10000, { spawnHelper });
  assert.deepEqual(actual, cases[0].rows, "the helper returns every original row, including unknown and older PIDs");
  assert.equal(helperCalls, 1);
  const observed = JSON.parse(output.toString("utf8")).observed;
  assert.deepEqual(observed.slice(0, cases.length).map((entry: { label: string; selected: number[]; refused: boolean }) => [entry.label, entry.selected, entry.refused]), cases.map(c => [c.label, c.expected, false]));
  assert.ok(observed.slice(cases.length).every((entry: { selected: number[]; refused: boolean }) => entry.refused && entry.selected.length === 0),
    "duplicate/invalid inventory rows are rejected before any target selection or physical termination");
  assert.deepEqual(processes.ownedProcessTree(root, [child]).unverified, [child], "cached orphan ancestry remains unverified in the final JS guard");
});

test("Codex combined stop: no root evidence or invalid known identity cannot start any termination helper", async () => {
  const root = row(900001, 900000, birth());
  let started = 0;
  const spawnHelper = () => { started++; throw new Error("NO_HELPER_WITHOUT_IDENTITY"); };
  const reason = process.platform === "win32" ? "process_identity_invalid" : "process_termination_platform_unsupported";
  await assert.rejects(processes.scanAndTerminateVerifiedProcesses(null, [], 5000, { spawnHelper }), { message: reason });
  await assert.rejects(processes.scanAndTerminateVerifiedProcesses(root, [{ ...root, creationTime: "not-a-birth" }], 5000, { spawnHelper }), { message: reason });
  assert.equal(started, 0);
});

function dtoChild(pid: number) {
  const stream = () => Object.assign(new EventEmitter(), { destroy() {} });
  return Object.assign(new EventEmitter(), { pid, exitCode: null as number | null, signalCode: null,
    stdin: { end() {}, on() {}, destroy() {} }, stdout: stream(), stderr: stream(), unref() {} });
}

async function dtoLifecycle(t: TestContext, hung: boolean) {
  const controller = new AbortController(), signals = new EventEmitter(), child = dtoChild(900001);
  const root = row(child.pid, process.pid, birth()), lateChild = row(900002, child.pid, (BigInt(root.creationTime) + 1n).toString());
  const trace: { combined: boolean; closedAtStart: boolean; script: string }[] = [];
  const originalSpawn = childProcess.spawn;
  let ownSpawn = 0, lateTimer: ReturnType<typeof setTimeout> | undefined;
  const closeOwn = () => { child.exitCode = 1; child.emit("exit", 1, null); child.emit("close", 1, null); };
  const mockedSpawn = ((executable: string, args: string[], options: childProcess.SpawnOptions) => {
    if (executable === "SYNTHETIC_COMBINED_STOP_DTO_ONLY") { ownSpawn++; return child; }
    if (executable !== "powershell.exe") return originalSpawn(executable, args, options);
    const script = args[4], combined = script.includes("$seeds =");
    trace.push({ combined, closedAtStart: child.exitCode !== null, script });
    const helper = Object.assign(new EventEmitter(), { stdout: Object.assign(new EventEmitter(), { destroy() {} }), unref() {},
      kill() { queueMicrotask(() => helper.emit("close", 1)); return true; } });
    const number = trace.length;
    if (hung && combined) return helper;
    queueMicrotask(() => {
      const payload = number === 1 ? [root] : combined ? { rows: [root, lateChild], results: [{ pid: lateChild.pid, status: "terminated" }, { pid: root.pid, status: "terminated" }] } : [];
      helper.stdout.emit("data", Buffer.from(JSON.stringify(payload)));
      if (combined) closeOwn();
      helper.emit("close", 0);
      if (number === 1) setImmediate(() => {
        controller.abort();
        if (hung) lateTimer = setTimeout(closeOwn, 100);
      });
    });
    return helper;
  }) as typeof childProcess.spawn;
  const mock = t.mock.method(childProcess, "spawn", mockedSpawn);
  syncBuiltinESMExports();
  try {
    const result = await processes.runCodexProcess({ executable: "SYNTHETIC_COMBINED_STOP_DTO_ONLY", args: [], cwd: process.cwd(),
      timeoutMs: 10000, cleanupGraceMs: hung ? 50 : 8000, signal: controller.signal, signalTarget: signals });
    assert.equal(ownSpawn, 1);
    assert.ok(trace.some(entry => entry.combined), "the default physical Windows cleanup branch must be exercised");
    assert.equal(result.receipt.interrupted, "aborted");
    assert.equal(result.receipt.passed, false, "DTO bookkeeping and an interrupted run are not a passing Native receipt");
    if (!hung) {
      assert.equal(result.receipt.cleanupConfirmed, true);
      assert.deepEqual(result.receipt.cleanupErrors, []);
      assert.deepEqual(result.receipt.remainingOwned, []);
      assert.equal(trace[1].combined, true, "do not launch a redundant standalone snapshot before combined fresh scan/termination");
      assert.ok(trace.slice(2).some(entry => !entry.combined && entry.closedAtStart), "a separate NEW post-close full inventory is still mandatory");
      assert.equal(result.receipt.inventoryVerification.finalScan.closedAtStart, true);
      assert.deepEqual(processes.inventoryVerificationFindings(result.receipt.inventoryVerification, result.receipt), []);
    } else {
      assert.equal(result.receipt.cleanupConfirmed, false);
      assert.ok(result.receipt.cleanupErrors.includes("process_inventory_failed"));
      assert.ok(result.receipt.cleanupErrors.includes("owned_process_exit_unconfirmed"));
      assert.equal(result.receipt.inventoryVerification.finalScan, null);
      const immutable = JSON.stringify(result.receipt);
      await new Promise(resolve => setTimeout(resolve, 150));
      assert.equal(child.exitCode, 1, "the explicitly late DTO close actually arrived");
      assert.equal(JSON.stringify(result.receipt), immutable, "a late exit cannot rewrite the failed bounded receipt");
    }
    assert.equal(signals.listenerCount("SIGINT"), 0); assert.equal(signals.listenerCount("SIGTERM"), 0);
    return result;
  } finally { mock.mock.restore(); syncBuiltinESMExports(); clearTimeout(lateTimer); }
}

test("Codex combined stop: default Windows lifecycle discovers fresh late-child rows then demands a NEW post-close query", async t => {
  if (process.platform !== "win32") { assert.equal(typeof processes.scanAndTerminateVerifiedProcesses, "function"); return; }
  await dtoLifecycle(t, false);
});

test("Codex combined stop: original cleanup deadline remains a failure even when a DTO close arrives later", async t => {
  if (process.platform !== "win32") { assert.equal(typeof processes.runCodexProcess, "function"); return; }
  await dtoLifecycle(t, true);
});

test("Codex combined stop: a custom failing snapshot does not implicitly opt in to a physical PowerShell inventory or kill", async t => {
  const controller = new AbortController(), signals = new EventEmitter(), child = dtoChild(900001);
  const root = row(child.pid, process.pid, birth());
  let snapshots = 0, physicalHelpers = 0;
  const originalSpawn = childProcess.spawn;
  const mock = t.mock.method(childProcess, "spawn", ((executable: string, args: string[], options: childProcess.SpawnOptions) => {
    if (executable === "SYNTHETIC_CUSTOM_SNAPSHOT_ONLY") return child;
    if (executable === "powershell.exe") { physicalHelpers++; throw new Error("CUSTOM_SNAPSHOT_MUST_NOT_BE_BYPASSED"); }
    return originalSpawn(executable, args, options);
  }) as unknown as typeof childProcess.spawn);
  syncBuiltinESMExports();
  try {
    const result = await processes.runCodexProcess({ executable: "SYNTHETIC_CUSTOM_SNAPSHOT_ONLY", args: [], cwd: process.cwd(),
      timeoutMs: 10000, cleanupGraceMs: 50, signal: controller.signal, signalTarget: signals,
      snapshot: async () => {
        snapshots++;
        if (snapshots === 1) { setImmediate(() => controller.abort()); return [root]; }
        throw new Error("process_inventory_unreadable");
      } });
    assert.equal(physicalHelpers, 0);
    assert.ok(snapshots > 1, "the original injected inventory still owns cleanup observations");
    assert.equal(result.receipt.cleanupConfirmed, false);
    assert.equal(result.receipt.passed, false);
    assert.equal(result.receipt.inventoryVerification.finalScan, null);
    assert.ok(result.receipt.cleanupErrors.includes("process_inventory_failed"));
    assert.equal(result.receipt.interrupted, "aborted");
  } finally { mock.mock.restore(); syncBuiltinESMExports(); }
});

test("Codex combined stop: an unclosed combination never launches a second termination helper despite remaining cleanup budget", async t => {
  if (process.platform !== "win32") { assert.equal(typeof processes.scanAndTerminateVerifiedProcesses, "function"); return; }
  const child = dtoChild(900001), root = row(child.pid, process.pid, birth()), controller = new AbortController();
  let first = true, combinations = 0, terminations = 0, snapshots = 0;
  const mock = t.mock.method(childProcess, "spawn", ((executable: string) => {
    assert.equal(executable, "SYNTHETIC_UNCLOSED_COMBINATION_ONLY", "no physical helper is permitted in this DTO regression");
    return child;
  }) as unknown as typeof childProcess.spawn);
  syncBuiltinESMExports();
  try {
    const result = await processes.runCodexProcess({ executable: "SYNTHETIC_UNCLOSED_COMBINATION_ONLY", args: [], cwd: process.cwd(),
      timeoutMs: 10000, cleanupGraceMs: 8000, inventoryHelperTimeoutMs: 5000, signal: controller.signal, signalTarget: new EventEmitter(),
      snapshot: async () => {
        snapshots++;
        if (first) { first = false; setImmediate(() => controller.abort()); return [root]; }
        throw new Error("UNCONFIRMED_HELPER_MUST_BLOCK_ANOTHER_SNAPSHOT");
      },
      combinedScan: async () => {
        combinations++;
        throw Object.assign(new Error("process_helper_close_unconfirmed"), { helperCloseConfirmed: false, helperFailureReason: "process_helper_timeout" });
      },
      terminate: async () => { terminations++; throw new Error("NO_SECOND_KILL_AFTER_UNCLOSED_COMBINED_HELPER"); } });
    assert.equal(combinations, 1); assert.equal(terminations, 0); assert.equal(snapshots, 1);
    assert.equal(result.receipt.cleanupGraceMs, 8000); assert.equal(result.receipt.inventoryHelperTimeoutMs, 5000);
    assert.ok(result.receipt.elapsedMs < 5000, "this specifically leaves original cleanup time, rather than racing a 50ms total deadline");
    assert.equal(result.receipt.cleanupConfirmed, false); assert.equal(result.receipt.passed, false);
    assert.ok(result.receipt.cleanupErrors.includes("process_helper_close_unconfirmed"));
    assert.ok(result.receipt.cleanupErrors.includes("owned_process_exit_unconfirmed"));
    assert.equal(result.receipt.inventoryVerification.finalScan, null);
  } finally { mock.mock.restore(); syncBuiltinESMExports(); }
});

test("Codex combined stop: output limit before initial identity admission chooses combined cleanup after the pending helper closes", async t => {
  if (process.platform !== "win32") { assert.equal(typeof processes.scanAndTerminateVerifiedProcesses, "function"); return; }
  const child = dtoChild(900001), root = row(child.pid, process.pid, birth()), signals = new EventEmitter();
  const trace: { combined: boolean; closedAtStart: boolean }[] = [], events: string[] = [];
  let ownSpawns = 0, activeHelpers = 0, maximumActiveHelpers = 0, helperKills = 0, standaloneTerminations = 0;
  const closeOwn = () => {
    if (child.exitCode !== null) return;
    events.push("owned.close"); child.exitCode = 1; child.emit("exit", 1, null); child.emit("close", 1, null);
  };
  const mock = t.mock.method(childProcess, "spawn", ((executable: string, args: string[]) => {
    if (executable === "SYNTHETIC_OUTPUT_BEFORE_ADMISSION_DTO_ONLY") {
      ownSpawns++; events.push("owned.spawn"); return child;
    }
    // Every helper is an EventEmitter DTO. There is deliberately no fallback to
    // originalSpawn: an unrecognised executable cannot start a real process.
    assert.equal(executable, "powershell.exe", "only the explicitly mocked helper command is allowed");
    assert.deepEqual(args.slice(0, 4), ["-NoLogo", "-NoProfile", "-NonInteractive", "-Command"]);
    const combined = args[4].includes("$seeds ="), number = trace.length + 1;
    trace.push({ combined, closedAtStart: child.exitCode !== null });
    activeHelpers++; maximumActiveHelpers = Math.max(maximumActiveHelpers, activeHelpers);
    events.push(`helper.${number}.spawn`);
    let helperClosed = false;
    const helper = Object.assign(new EventEmitter(), {
      stdout: Object.assign(new EventEmitter(), { destroy() {} }), unref() {},
      kill() { helperKills++; queueMicrotask(() => closeHelper(1)); return true; },
    });
    const closeHelper = (code: number) => {
      if (helperClosed) return;
      helperClosed = true; activeHelpers--; events.push(`helper.${number}.close`); helper.emit("close", code);
    };
    queueMicrotask(() => {
      if (helperClosed) return;
      if (number === 1) {
        // The initial physical-query DTO is still pending and production has
        // not admitted its identity when the real output-limit listener fires.
        events.push("owned.output-limit"); child.stdout.emit("data", Buffer.from("xx"));
        helper.stdout.emit("data", Buffer.from(JSON.stringify([root])));
      } else if (combined) {
        helper.stdout.emit("data", Buffer.from(JSON.stringify({ rows: [root], results: [{ pid: root.pid, status: "terminated" }] })));
        closeOwn();
      } else {
        helper.stdout.emit("data", Buffer.from(JSON.stringify(child.exitCode === null ? [root] : [])));
      }
      closeHelper(0);
    });
    return helper;
  }) as unknown as typeof childProcess.spawn);
  syncBuiltinESMExports();
  try {
    const result = await processes.runCodexProcess({ executable: "SYNTHETIC_OUTPUT_BEFORE_ADMISSION_DTO_ONLY", args: [], cwd: process.cwd(),
      timeoutMs: 10000, cleanupGraceMs: 15000, inventoryHelperTimeoutMs: 10000, maxOutputBytes: 1, signalTarget: signals,
      combinedScan: processes.scanAndTerminateVerifiedProcesses,
      // The pre-fix standalone branch is kept finite, so its first failure is
      // the precise combined-selection assertion below, not a fixture timeout.
      terminate: async (targets: { pid: number }[]) => {
        standaloneTerminations++; events.push("standalone.terminate");
        assert.deepEqual(targets.map(target => target.pid), [root.pid]); closeOwn();
      } });
    assert.equal(ownSpawns, 1); assert.equal(trace.length, 3);
    assert.ok(events.indexOf("owned.output-limit") < events.indexOf("helper.1.close"), "output limit must precede initial helper close and identity admission");
    assert.equal(trace[0].combined, false); assert.equal(trace[0].closedAtStart, false);
    assert.equal(trace[1].combined, true, "stop intent must use the identity admitted while awaiting the pending initial helper, not a captured root-null decision");
    assert.equal(trace[1].closedAtStart, false);
    assert.equal(trace[2].combined, false); assert.equal(trace[2].closedAtStart, true, "a separate NEW post-close pure inventory remains mandatory");
    assert.equal(standaloneTerminations, 0); assert.equal(maximumActiveHelpers, 1); assert.equal(activeHelpers, 0); assert.equal(helperKills, 0);
    assert.equal(result.receipt.outputLimitExceeded, true); assert.deepEqual(result.receipt.stopReasons, ["output_limit"]);
    assert.equal(result.receipt.passed, false); assert.equal(result.receipt.logsComplete, false); assert.equal(result.receipt.timedOut, false);
    assert.equal(result.receipt.closeConfirmed, true); assert.equal(result.receipt.cleanupConfirmed, true);
    assert.equal(result.receipt.rootIdentity.pid, root.pid); assert.deepEqual(result.receipt.remainingOwned, []);
    assert.deepEqual(result.receipt.unverifiedDescendantPids, []); assert.deepEqual(result.receipt.cleanupErrors, []);
    assert.equal(result.receipt.inventoryVerification.failures, 0); assert.equal(result.receipt.inventoryVerification.attempts, 3);
    assert.equal(result.receipt.inventoryVerification.finalScan.sequence, 3); assert.equal(result.receipt.inventoryVerification.finalScan.closedAtStart, true);
    assert.equal(result.receipt.capturedBytes.stdout, 1); assert.equal(result.receipt.observedBytes.stdout, 2);
    assert.equal(signals.listenerCount("SIGINT"), 0); assert.equal(signals.listenerCount("SIGTERM"), 0);
  } finally { mock.mock.restore(); syncBuiltinESMExports(); }
});
