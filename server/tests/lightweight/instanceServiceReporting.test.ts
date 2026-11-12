// Reporting-only PowerShell regressions. Extracted production functions run with
// synthetic OS/record seams: no services, native handles, HTTP, or task records.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { promises as fs } from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const services = fileURLToPath(new URL("../../../tools/lightweight/instance/services.ps1", import.meta.url));
const quote = (value: string) => `'${value.replaceAll("'", "''")}'`;
const windows = { skip: process.platform !== "win32" && "Windows PowerShell reporting fixture only" };

interface Candidate { pid: number; commandLine: string; classification?: string; terminationPermitted?: boolean }
interface Report {
  clean: boolean; cleanScope: string; fullProcessTreeCleanupConfirmed: boolean;
  topRolesExitConfirmed: boolean; portsClear: boolean;
  instanceNodeProcessesAfter: Candidate[]; instanceNodeProcessesAfterNotice: string;
  rootReferenceNodeCandidatesAfter: Candidate[];
  unclearedOrUnknownChildren: { pid: number }[];
  descendantsStopped: number;
}
interface Scenario { report: Report; stopCalls: number; moved: number; publishedSame: boolean; stoppedPids: number[] }

function reportingFixture(): Record<string, Scenario> {
  const script = `
$ErrorActionPreference='Stop'; $ProgressPreference='SilentlyContinue'
[Console]::OutputEncoding=New-Object Text.UTF8Encoding($false)
$tokens=$null; $parseErrors=$null
$ast=[Management.Automation.Language.Parser]::ParseFile(${quote(services)},[ref]$tokens,[ref]$parseErrors)
if ($parseErrors.Count -ne 0) { throw 'PRODUCTION_SCRIPT_PARSE_FAILED' }
foreach ($name in @('Test-Contains','Get-InstanceNodeProcesses','Invoke-Stop')) {
  $definitions=@($ast.FindAll({param($node) $node -is [Management.Automation.Language.FunctionDefinitionAst] -and $node.Name -ceq $name},$true))
  if ($definitions.Count -ne 1) { throw 'EXACT_PRODUCTION_FUNCTION_REQUIRED' }
  . ([ScriptBlock]::Create($definitions[0].Extent.Text))
}
$Root='C:\\neutral instance'; $StateDirectory=$Root+'\\reports'; $StateFile=$StateDirectory+'\\started-processes.json'
$script:record=[pscustomobject]@{root=$Root;processIdentitySchema='instance-process-identity-v1';pids=[pscustomobject]@{backend=101;relay=102;frontend=103};processIdentities=[pscustomobject]@{backend=[pscustomobject]@{pid=101};relay=[pscustomobject]@{pid=102};frontend=[pscustomobject]@{pid=103}}}
function Get-InstancePorts { return [pscustomobject]@{backendPort=19001;relayPort=19002;frontendPort=19003} }
function Test-Path { param($LiteralPath,$PathType) return $true }
function Read-Utf8Json { param($Path) return $script:record }
function Get-Roles { param($Ports) return @([pscustomobject]@{role='backend';port=$Ports.backendPort;entry=$Root+'\\server\\dist\\index.js'},[pscustomobject]@{role='relay';port=$Ports.relayPort;entry=$Root+'\\tools\\live-api-relay.mjs'},[pscustomobject]@{role='frontend';port=$Ports.frontendPort;entry=$Root+'\\tools\\stable-frontend.mjs'}) }
function Get-Listener { param($Port) return @() }
function Get-CimInstance { param($ClassName,$Filter,$ErrorAction) if ($ClassName -cne 'Win32_Process' -or $Filter -cne "Name='node.exe'") { throw 'UNEXPECTED_CIM_QUERY' }; return $script:nodeRows }
function Stop-Owned { param($Entries,$Reason) $script:stopCalls++; $script:stoppedPids=@($Entries | ForEach-Object {$_.pid}); if ($Reason -cne 'stop') { throw 'UNEXPECTED_STOP_REASON' }; return [pscustomobject]@{attemptId='00000000-0000-4000-8000-000000000001';topRoles=$script:stopRows;childObservations=$script:children} }
function Write-SafetyNew { param($Leaf,$Value) $script:published=$Value; return [pscustomobject]@{file=$Leaf} }
function Move-Item { param($LiteralPath,$Destination) $script:moved++; if ($LiteralPath -cne $StateFile) { throw 'UNEXPECTED_MOVE' } }
function Start-Sleep { throw 'REPORT_FIXTURE_NEVER_WAITS_FOR_REAL_PORTS' }
function Open-OwnedHandle { throw 'REPORT_FIXTURE_NO_NATIVE_HANDLE' }
function Stop-Process { throw 'REPORT_FIXTURE_NO_PROCESS_STOP' }
function Invoke-LocalJson { throw 'REPORT_FIXTURE_NO_HTTP' }
function Get-ProcessInfo { throw 'REPORT_FIXTURE_NO_PROCESS_INSPECTION' }
function Run-Scenario([string]$kind) {
  $script:stopCalls=0; $script:moved=0; $script:published=$null; $script:children=@(); $script:nodeRows=@()
  $script:stopRows=@(@('backend','relay','frontend') | ForEach-Object {[pscustomobject]@{role=$_;action='stop';actionFacts=[pscustomobject]@{exitConfirmed=$true}}})
  if ($kind -ceq 'observer') { $script:nodeRows=@([pscustomobject]@{ProcessId=900;CommandLine='node observer.mjs --root "'+$Root+'"'},[pscustomobject]@{ProcessId=901;CommandLine='node unrelated.mjs --root C:\\elsewhere'}) }
  if ($kind -ceq 'exitUnconfirmed') { $script:stopRows[0].actionFacts.exitConfirmed=$false }
  if ($kind -ceq 'alreadyExited') { $script:stopRows[0]=[pscustomobject]@{role='backend';action='already_exited';stopped=$false} }
  if ($kind -ceq 'missingRole') { $script:stopRows=@($script:stopRows[0],$script:stopRows[1]) }
  if ($kind -ceq 'unknownChild') { $script:children=@([pscustomobject]@{pid=904;stillLiveOrUnknown=$true;classification='unverified_observation';terminationPermitted=$false}) }
  $report=Invoke-Stop
  return [pscustomobject]@{report=$report;stopCalls=$script:stopCalls;moved=$script:moved;publishedSame=[Object]::ReferenceEquals($report,$script:published);stoppedPids=$script:stoppedPids}
}
$results=[ordered]@{}
foreach ($kind in @('observer','quiet','exitUnconfirmed','alreadyExited','missingRole','unknownChild')) { $results[$kind]=Run-Scenario $kind }
[Console]::WriteLine(($results | ConvertTo-Json -Depth 12 -Compress))
`;
  const child = spawnSync(path.join(process.env.SystemRoot ?? "C:\\Windows", "System32", "WindowsPowerShell", "v1.0", "powershell.exe"),
    ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-EncodedCommand", Buffer.from(script, "utf16le").toString("base64")],
    { encoding: "buffer", windowsHide: true, timeout: 15_000, maxBuffer: 512_000 });
  assert.equal(child.error, undefined);
  const stdout = new TextDecoder("utf-8", { fatal: true }).decode(child.stdout);
  const stderr = new TextDecoder("utf-8", { fatal: true }).decode(child.stderr);
  assert.equal(child.status, 0, stderr || stdout);
  assert.equal(child.signal, null);
  assert.equal(stderr, "");
  return JSON.parse(stdout) as Record<string, Scenario>;
}

test("instance service script retains its PowerShell 5 UTF-8 BOM", async () => {
  const raw = await fs.readFile(services);
  assert.deepEqual([...raw.subarray(0, 3)], [0xef, 0xbb, 0xbf]);
});

test("root-string observer is retained as a non-owned candidate, never identified or stopped as an instance worker", windows, () => {
  const { observer } = reportingFixture();
  const legacy = [{ pid: 900, commandLine: 'node observer.mjs --root "C:\\neutral instance"' }];
  assert.deepEqual(observer.report.instanceNodeProcessesAfter, legacy, "legacy rows stay unchanged and foreign root stays out");
  assert.deepEqual(observer.report.rootReferenceNodeCandidatesAfter, legacy.map(row => ({ ...row,
    classification: "root_substring_observation_not_ownership", terminationPermitted: false })));
  assert.match(observer.report.instanceNodeProcessesAfterNotice, /not ownership.*instance-worker.*permission to terminate/);
  assert.equal(observer.report.topRolesExitConfirmed, true);
  assert.equal(observer.report.portsClear, true);
  assert.equal(observer.report.clean, false, "an unowned candidate is not silently discarded to obtain clean");
  assert.equal(observer.report.fullProcessTreeCleanupConfirmed, false);
  assert.equal(observer.report.descendantsStopped, 0);
  assert.deepEqual(observer.stoppedPids, [103, 102, 101], "only the original recorded roles, in original order");
  assert.equal(observer.stopCalls, 1);
  assert.equal(observer.moved, 1);
  assert.equal(observer.publishedSame, true);
});

test("report separates confirmed top-role exits and clear ports without relaxing unknown-child cleanliness", windows, () => {
  const results = reportingFixture();
  assert.equal(results.quiet.report.topRolesExitConfirmed, true);
  assert.equal(results.quiet.report.portsClear, true);
  assert.equal(results.quiet.report.clean, true);
  for (const kind of ["exitUnconfirmed", "alreadyExited", "missingRole"]) {
    assert.equal(results[kind].report.topRolesExitConfirmed, false, kind);
    assert.equal(results[kind].report.portsClear, true);
  }
  assert.equal(results.unknownChild.report.clean, false);
  assert.deepEqual(results.unknownChild.report.unclearedOrUnknownChildren.map(row => row.pid), [904]);
  assert.deepEqual(results.unknownChild.stoppedPids, [103, 102, 101]);
  assert.equal(results.unknownChild.report.fullProcessTreeCleanupConfirmed, false);
  assert.equal(results.unknownChild.report.cleanScope, "top_roles_ports_and_observed_candidates_only");
});
