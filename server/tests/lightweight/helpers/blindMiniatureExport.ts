// An export with a miniature build (M10b preparation review, fix batch 6): what prepare-run.mjs completePrepare reads of the build, so that a
// prepare runs to its prepare record without deploy.mjs. The two shared policy modules are this checkout's own (they import nothing); the
// engine's transport, the built mount and the release contract are stand-ins with the shapes prepare checks (the dry run of the M10b
// preparation checked them on a real build). blindCarry.test.ts and blindChainCarryLevel3.test.ts each had the same copy of it; the M11b
// attempt 4 preparation review, chunk 3 (finding idx 6), moved it here when prepare began to read the export's author instruction
// (deployedInstructionOf): the export now also holds the harness's instruction and spawn prompt files, as a commit that has them does.
import { promises as fs } from "node:fs";
import path from "node:path";
import { BLIND_DIR, REPOSITORY } from "./blindHarness.js";

const RECORDS = ".lightweight-instance";

export const MINIATURE_TRANSPORT = `export class LightweightTransport {
  constructor({ models, fetch, env }) { this.models = models; this.fetch = fetch; this.env = env; }
  async send(request) {
    const model = this.models.find(item => item.id === request.model.id);
    const key = this.env[model.apiKeyEnv];
    if (!key) throw Object.assign(new Error("no key variable"), { kind: "model_unavailable", options: { localRefusal: true } });
    const response = await this.fetch(model.baseUrl + "/chat/completions", { method: "POST", headers: { Authorization: "Bearer " + key, "Content-Type": "application/json" },
      body: JSON.stringify({ model: model.model, messages: [{ role: "user", content: request.requestText }] }) });
    const body = await response.json();
    return { text: body.choices[0].message.content, finishReason: body.choices[0].finish_reason };
  }
}
`;

/**
 * What the export holds of tools/lightweight/blind's .txt files (the author instructions and the spawn prompt of the harness under test,
 * as a commit that has them holds them): all of them unless omit names some (a commit made without a new file); replace writes other
 * bytes in place of a file's (a commit that holds another text under the name).
 */
export interface MiniatureInstructionFiles { omit?: string[]; replace?: Record<string, string | Buffer> }

/** deploy.mjs in miniature, for prepareInstance's inject.exportInstance. */
export function miniatureExport(fingerprint: string, instructionFiles: MiniatureInstructionFiles = {}) {
  return async (into: string, commit: string) => {
    for (const directory of [RECORDS, "shared", "data", path.join("server", "dist", "lightweight"), "tools"]) await fs.mkdir(path.join(into, directory), { recursive: true });
    for (const name of ["model-capacity.mjs", "workflow-timeouts.mjs"]) await fs.copyFile(path.join(REPOSITORY, "shared", name), path.join(into, "shared", name));
    await fs.writeFile(path.join(into, "server", "dist", "lightweight", "mount.js"), "// lightweightCallTimeoutFromEnv(env) gives callTimeoutMs\nexport {};\n");
    // Simulate the historical deployed backend's own path producer, not a production fallback when its build is missing.
    await fs.mkdir(path.join(into, "server", "dist", "lightweight", "service"));
    await fs.writeFile(path.join(into, "server", "dist", "lightweight", "service", "paths.js"),
      'import path from "node:path"; export const lightweightPaths = appDataRoot => ({ tasks: path.join(appDataRoot, "lightweight", "tasks") });\n');
    await fs.writeFile(path.join(into, "server", "dist", "lightweight", "transport.js"), MINIATURE_TRANSPORT);
    await fs.writeFile(path.join(into, "tools", "release-contract.mjs"), `export async function createReleaseContract() { return { fingerprint: "${fingerprint}", sourceFileCount: 1 }; }\n`);
    const blind = path.join(into, "tools", "lightweight", "blind");
    await fs.mkdir(blind, { recursive: true });
    for (const entry of (await fs.readdir(BLIND_DIR)).sort()) {
      if (entry.endsWith(".txt") && !(instructionFiles.omit ?? []).includes(entry)) await fs.copyFile(path.join(BLIND_DIR, entry), path.join(blind, entry));
    }
    for (const [name, bytes] of Object.entries(instructionFiles.replace ?? {})) await fs.writeFile(path.join(blind, name), bytes);
    const record = { commit, release: { builtEqualsRederived: true, built: { fingerprint }, rederivedFromExportPlusOverride: { fingerprint }, pristine: { fingerprint } },
      models: { mode: "none" }, appData: { mode: "none" }, archive: { files: 6 }, localRuntimeOverride: { afterSha256: "0".repeat(64) }, junctions: [] };
    await fs.writeFile(path.join(into, RECORDS, "deploy-record.json"), JSON.stringify(record));
    return { status: 0, stdout: JSON.stringify(record), stderr: "" };
  };
}
