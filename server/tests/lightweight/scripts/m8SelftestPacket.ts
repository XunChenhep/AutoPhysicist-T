// Self-test packet of the blind harness (implementation plan M8; blind-procedure.md section 10). The real
// lightweight service sends stage 01 (Reference Intake) of a constructed task (a synthetic source note, no
// real paper) to the real relay (tools/live-api-relay.mjs, port taken from port 0); the harness makes
// packets/req-0001 from the relay inbox exactly as in a blind run. The task is then stopped and the relay
// ended, so the run directory is an offline run (no live relay) whose one request is queued: a coordinator
// can point a real Plan author at it (begin, claim, spawn, publish, audit, audit-final). No model is called.
// With a packets root (a new directory outside the repository, as run-01 uses) the packet lies there.
// A failure that left anything in the self-test directory (SELFTEST_GENERATION_FAILED: after the run was made, or while initRun was
// writing it) needs a rerun with a new self-test directory, and with a new packets root once that exists; the error says which and
// names what the attempt left. Any other error wrote nothing there (blind-procedure.md section 10, "生成失败与重跑").
//   npx tsx tests/lightweight/scripts/m8SelftestPacket.ts [<selftest directory>] [<canary record>] [<packets root>]
import os from "node:os";
import path from "node:path";
import { generateSelftestPacket, REPOSITORY } from "../helpers/blindHarness.js";

const selftest = path.resolve(process.argv[2] ?? path.join(REPOSITORY, "output", "lightweight-impl", "M8", "selftest"));
const canaryRecord = path.resolve(process.argv[3] ?? path.join(REPOSITORY, "output", "lightweight-impl", "M8", "probe", "canary-record.json"));
const packetsRoot = process.argv[4] ? path.resolve(process.argv[4]) : null;
const transcripts = path.join(os.homedir(), ".claude", "projects", "F--");

// The generator is helpers/blindHarness.ts generateSelftestPacket (run made first in the empty directory; M10b step 0 fix).
const summary = await generateSelftestPacket({ selftest, canaryRecord, packetsRoot, transcripts });
process.stdout.write(`${JSON.stringify(summary, null, 2)}\n`);
