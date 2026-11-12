// Host process of the V2 restart test (v2/python.real.v2.ts, M11a): an engine with the real program execution runs the first
// stage of a task whose answer asks for one program run, and writes <task>/host-ready.json once the program is running; the
// test then ends this process as a crash would (taskkill /F without /T), restarts the task in its own process and checks that
// the run is reconciled and nothing is left running. No model is called (the answer is scripted); nothing leaves the machine.
//   npx tsx tests/lightweight/scripts/m11aProgramHost.ts <task root>
import { promises as fs } from "node:fs";
import path from "node:path";
import { LightweightEngine } from "../../../src/lightweight/engine.js";
import { PythonTools } from "../../../src/lightweight/tools/python.js";
import type { ProviderRequest } from "../../../src/lightweight/types.js";

const root = process.argv[2];
if (!root) { process.stderr.write("usage: m11aProgramHost.ts <task root>\n"); process.exit(2); }
const tools = new PythonTools();
const provider = { send: async (request: ProviderRequest) => ({ finishReason: "stop",
  text: request.requestText.includes("## Tool rounds of this stage") ? "Delivered.\n" : "Run it.\n=== AP:TOOL-REQUESTS ===\n[{\"tool\": \"python\", \"entrypoint\": \"working/long.py\"}]\n" }) };
const engine = await LightweightEngine.open(root, { provider, tools });
void engine.advance();
for (let waited = 0; waited < 60_000; waited += 50) {
  const [run] = tools.running(root);
  const stdout = run ? await fs.readFile(path.join(root, ...run.stdout.path.split("/")), "utf8").catch(() => "") : "";
  if (run?.pid && /child \d+/.test(stdout)) {
    await fs.writeFile(path.join(root, "host-ready.json"), JSON.stringify({ hostPid: process.pid, programPid: run.pid, execId: run.execId, stdout }));
    break;
  }
  await new Promise(resolve => setTimeout(resolve, 50));
}
// Wait to be ended by the test.
setInterval(() => undefined, 1_000);
