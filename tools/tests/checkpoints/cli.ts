import path from "node:path";
import { fileURLToPath } from "node:url";
import { captureCheckpoint, discoverCheckpoints, verifyCheckpoint } from "./storage.js";
import { adoptProgramAmendmentReplay, adoptProviderInputReplay, createReplay, inspectReplay, labVersion, prepareReplay, submitReplay } from "./runner.js";

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
const [command, ...words] = process.argv.slice(2);
const options = new Map<string, string>();
function required(key: string) { const value = options.get(key); if (!value) throw Error(`Missing --${key}`); return value; }
async function main() {
  if (!command || command === "help") {
    console.log(`Offline checkpoint lab (no HTTP, model, retrieval or execution adapters).
Run with: server/node_modules/.bin/tsx tools/tests/checkpoints/cli.ts COMMAND [OPTIONS]
discover --session ID [--source-root PATH]
capture --session ID [--revision N] [--label TEXT] [--source-root PATH]
verify --checkpoint SHA256
create --checkpoint SHA256 --run NAME [--clock-at UNIX_MS]
adopt-provider-input --run NAME --expected-revision N --snapshot-sha256 SHA256
adopt-program-amendment --run NAME --expected-revision N --snapshot-sha256 SHA256
prepare --run NAME
submit --run NAME --binding FILE --answer FILE --origin historical_replay|new_blind_answer
inspect --run NAME
All commands accept --lab PATH (default: output/checkpoint-lab).
Capture never rewinds a live task. Restore creates a private test directory, never a web task.
Blind authors receive only exported *.prompt.txt, never the operator archive or CAS.
Historical response replay is mechanical regression only, NOT a new scientific pass.`);
    return;
  }
  for (let i = 0; i < words.length; i += 2) {
    const key = words[i];
    if (!key.startsWith("--") || !words[i + 1] || options.has(key.slice(2))) throw Error("Expected unique --option value pairs");
    options.set(key.slice(2), words[i + 1]);
  }
  const allowed: Record<string, string[]> = {
    discover: ["session", "source-root"], capture: ["session", "revision", "label", "source-root"],
    verify: ["checkpoint"], create: ["checkpoint", "run", "clock-at"], prepare: ["run"],
    "adopt-provider-input": ["run", "expected-revision", "snapshot-sha256"],
    "adopt-program-amendment": ["run", "expected-revision", "snapshot-sha256"],
    submit: ["run", "binding", "answer", "origin"], inspect: ["run"],
  };
  if (!allowed[command]) throw Error("Unknown command; use help");
  for (const key of options.keys()) if (key !== "lab" && !allowed[command].includes(key)) throw Error(`Unknown --${key}`);
  const labRoot = path.resolve(options.get("lab") ?? path.join(projectRoot, "output/checkpoint-lab"));
  const sourceRoot = path.resolve(options.get("source-root") ?? path.join(projectRoot, "app-data/v4"));
  const numeric = (key: string) => {
    const value = options.get(key);
    if (value === undefined) return undefined;
    if (!/^(0|[1-9]\d*)$/.test(value) || !Number.isSafeInteger(Number(value))) throw Error(`Invalid --${key}`);
    return Number(value);
  };
  let result: unknown;
  if (command === "discover") result = await discoverCheckpoints({ sessionRoot: path.join(sourceRoot, "sessions"), blobRoot: path.join(sourceRoot, "blobs"), sessionId: required("session") });
  if (command === "capture") result = await captureCheckpoint({ labRoot, sessionRoot: path.join(sourceRoot, "sessions"),
    blobRoot: path.join(sourceRoot, "blobs"), sessionId: required("session"), revision: numeric("revision"),
    label: options.get("label"), provenance: await labVersion() });
  if (command === "verify") result = await verifyCheckpoint(labRoot, required("checkpoint"));
  if (command === "create") result = await createReplay({ labRoot, checkpointId: required("checkpoint"), runId: required("run"), clockAt: numeric("clock-at") });
  if (command === "adopt-provider-input") {
    required("expected-revision");
    result = await adoptProviderInputReplay({ labRoot, runId: required("run"), expectedRevision: numeric("expected-revision")!,
      previousSessionSha256: required("snapshot-sha256") });
  }
  if (command === "adopt-program-amendment") {
    required("expected-revision");
    result = await adoptProgramAmendmentReplay({ labRoot, runId: required("run"), expectedRevision: numeric("expected-revision")!,
      previousSessionSha256: required("snapshot-sha256") });
  }
  if (command === "prepare") result = await prepareReplay(labRoot, required("run"));
  if (command === "submit") {
    const origin = required("origin");
    if (origin !== "historical_replay" && origin !== "new_blind_answer") throw Error("Explicit truthful answer provenance required");
    result = await submitReplay({ labRoot, runId: required("run"), bindingPath: path.resolve(required("binding")),
      answerPath: path.resolve(required("answer")), answerOrigin: origin });
  }
  if (command === "inspect") result = await inspectReplay(labRoot, required("run"));
  console.log(JSON.stringify(result, null, 2));
}
void main().catch(error => { console.error(error instanceof Error ? error.message : String(error)); process.exitCode = 1; });
