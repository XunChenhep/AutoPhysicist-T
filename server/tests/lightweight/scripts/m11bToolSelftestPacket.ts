// Tool-offering self-test packet of the blind harness (M11b attempt 1; M11b fix of 2026-09-30; blind-procedure.md sections 10 and 15).
// In a new or empty directory the task the instance under test carries is carried again, as prepare-run.mjs prepare --carry-from does
// (carry.mjs: the same checks, read only on the earlier instance, the copy checked file by file, the carry manifest); the self-test run made
// in <directory>\run carries the manifest's calls (reported apart, never bound); the real lightweight service, with the tool executor of an
// instance and the step 0 settings that shape a request (an execution configuration naming the instance's interpreter, the declared input
// limit, the stop boundary), advances the task: its first request, the one the instance's first author answers but for its call id, goes to
// the real relay (port taken from port 0) and becomes packets/req-0001 of that run; the task is stopped and the relay ended.
// The earlier instance must be at rest: for M11b (run-04 carries run-02's task) run this before run-04's services start, since the two
// instances share their ports and the carry's check refuses while anything listens on them (CARRY_EARLIER_RUNNING; nothing is written).
// A coordinator points a real Plan author at it (begin, claim, spawn, publish, audit, audit-final) and records
//   blind.mjs verify-author-selftest --run <blind run> --selftest <directory>\run
// which a run made with programToolSelftest requires (section 15). A carry refusal leaves the directory empty (it may be given again once
// the cause is removed); a failure after the generator wrote into the directory is SELFTEST_GENERATION_FAILED: a rerun needs a new
// directory, and a new packets root once that exists.
//   npx tsx tests/lightweight/scripts/m11bToolSelftestPacket.ts <selftest directory> <canary record> <packets root>
//     --carry-from <earlier instance> --carry-task <lw-id> [--accept-closed-unaudited req-NNNN[,...] --accept-closed-unaudited-note <text>]
//     --expect-stage <stage of the instance's first request> --input-tokens <N|none> --boundary <stage|none> --interpreter <instance>\.venv\Scripts\python.exe
// M11b attempt 3 (owner decision Q1): run-05 carries run-02's task (--expect-stage data_need_check --boundary data_intake_validation) and run-06
// carries run-05's (--carry-from <run-05> --expect-stage derivation_plan --boundary calculation_need_check; no --accept-closed-unaudited: run-05's own
// record passes, the acceptance of run-02's req-0011 travels in run-05's carry manifest). Any stage of the flow is taken (blindToolSelftestStages.test.ts).
// F1 (flow 1.5.0): the python note of a request names the packages installed in the configured interpreter, listed when the execution
// configuration is saved. The self-test therefore configures the instance's own interpreter, --interpreter <instance>\.venv\Scripts\python.exe
// (required; the one step 0 configures with control --action execution-config), instead of a placeholder file, so that its request is still
// the instance's first request but for the call id; only that listing starts it, no program runs.
import os from "node:os";
import path from "node:path";
import { LIGHTWEIGHT_STAGES, type StageId } from "../../../src/lightweight/stages.js";
import { blindUrl, generateToolSelftestPacket } from "../helpers/blindHarness.js";

const USAGE = "Usage: npx tsx tests/lightweight/scripts/m11bToolSelftestPacket.ts <selftest directory> <canary record> <packets root> "
  + "--carry-from <earlier instance> --carry-task <lw-id> [--accept-closed-unaudited req-NNNN[,...] --accept-closed-unaudited-note <text>] "
  + "--expect-stage <stage> --input-tokens <N|none> --boundary <stage|none> --interpreter <instance>\\.venv\\Scripts\\python.exe\n";
const fail = (message: string): never => { process.stderr.write(`${message}\n${USAGE}`); process.exit(2); };

const positional: string[] = [];
const named: Record<string, string> = {};
const args = process.argv.slice(2);
for (let index = 0; index < args.length; index += 1) {
  const arg = args[index];
  if (!arg.startsWith("--")) { positional.push(arg); continue; }
  const name = arg.slice(2);
  if (!["carry-from", "carry-task", "accept-closed-unaudited", "accept-closed-unaudited-note", "expect-stage", "input-tokens", "boundary", "interpreter"].includes(name)) fail(`Unknown option ${arg}.`);
  if (Object.hasOwn(named, name)) fail(`${arg} is given twice.`);
  if (index + 1 >= args.length) fail(`${arg} needs a value.`);
  index += 1;
  named[name] = args[index];
}
if (positional.length !== 3) fail("The self-test directory, the canary record and the packets root are required.");
const stage = (value: string | undefined, option: string, none: boolean): StageId | null => {
  if (none && value === "none") return null;
  if (!LIGHTWEIGHT_STAGES.some(item => item.id === value)) fail(`--${option} must be a stage id of the flow${none ? " or none" : ""}, not ${JSON.stringify(value)}.`);
  return value as StageId;
};
const expectStage = stage(named["expect-stage"], "expect-stage", false) as StageId;
const stopAfterStageId = stage(named.boundary, "boundary", true);
const tokens = named["input-tokens"];
if (tokens === undefined || (tokens !== "none" && !/^[1-9]\d*$/.test(tokens))) fail(`--input-tokens must be a positive integer or none, not ${JSON.stringify(tokens)}.`);
const inputTokens = tokens === "none" ? null : Number(tokens);
const interpreter = named.interpreter;
if (interpreter === undefined || !path.isAbsolute(interpreter)) fail(`--interpreter must be the absolute path of the instance's interpreter (<instance>\\.venv\\Scripts\\python.exe), not ${JSON.stringify(interpreter)}.`);
// The carry options are checked as prepare checks them (carry.mjs carryOptions: both or neither of --carry-from and --carry-task, the task id's
// form, --accept-closed-unaudited with its note); here the carry is required.
type CarryFrom = { earlier: string; taskId: string; acceptClosedUnaudited?: { labels: string[]; note: string } };
const carryModule = await import(blindUrl("carry.mjs")) as { carryOptions(options: Record<string, string>): CarryFrom | null };
let carry: CarryFrom | null = null;
try { carry = carryModule.carryOptions(named); } catch (error) { fail((error as Error).message); }
if (!carry) fail("--carry-from and --carry-task are required: the self-test carries the task of the instance under test.");

const summary = await generateToolSelftestPacket({ selftest: path.resolve(positional[0]), canaryRecord: path.resolve(positional[1]), packetsRoot: path.resolve(positional[2]),
  transcripts: path.join(os.homedir(), ".claude", "projects", "F--"), carryFrom: carry as CarryFrom, expectStage, inputTokens, stopAfterStageId, interpreter: path.resolve(interpreter) });
process.stdout.write(`${JSON.stringify(summary, null, 2)}\n`);
