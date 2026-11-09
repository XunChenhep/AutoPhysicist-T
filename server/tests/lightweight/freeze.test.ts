// Frozen objects (implementation plan 1.4) against the committed register docs/lightweight/freeze-register.json.
// Content is compared by the line-ending normalized sha256 (BOM removed, CRLF and CR to LF); the raw
// bytes must be exactly that content in one of the two checkout forms (all LF or all CRLF, no BOM),
// so a BOM, CR-only or mixed line endings are caught. Key register values are pinned here as well,
// so regenerating the register after changing a frozen object does not make this test pass.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { existsSync, promises as fs } from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const REPOSITORY = fileURLToPath(new URL("../../../", import.meta.url));
interface Register { forwardWorkflowSha256: string; serverSrcV4FileCount: number; files: { path: string; lfSha256: string }[] }

/** Values of the M0 register (output/lightweight-impl/M0/freeze-register.json) and of 3c0cffb, pinned in this test. */
const PINNED = {
  /** sha256 over the sorted lines "<path>\t<lfSha256>\n" of all 171 registered files. */
  registerDigest: "485be3dee00ca6fab99784970c787e4a6bb26b1e5fd93ca99cf993e21aa14ed1",
  fileCount: 171,
  serverSrcV4FileCount: 166,
  forwardWorkflowSha256: "f5aa1bcb87b62a3aee0ac1d1bca0380eb9286b357deb60f0072b635fd78e7253",
  workflowDefinitionLfSha256: "5d20ce7094fb34a00136dc82b84f1cede3214eb0a75b5a316209a49872c94a3b",
  /** M0 raw bytes of workflow-definition.json (the CRLF checkout form). */
  workflowDefinitionM0RawSha256: "2b2ab9a400853666d91bf66c3c983f77b242935954b2bc34acbd95eb93a6e3db",
  /** The one registered value that differs from M0: the protocol catalogue regenerated at 3c0cffb (line endings only). */
  catalogueM0LfSha256: "103cb205e8df63ae9d83634f918b044591be9680d6b87ebcf8e41f0787ecc017",
};

const sha256 = (bytes: Buffer | string) => createHash("sha256").update(bytes).digest("hex");
const normalize = (bytes: Buffer) => bytes.toString("utf8").replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n");
const lfSha256 = (bytes: Buffer) => sha256(Buffer.from(normalize(bytes), "utf8"));
const readRegister = async () => JSON.parse(await fs.readFile(path.join(REPOSITORY, "docs/lightweight/freeze-register.json"), "utf8")) as Register;

/** The raw bytes are the normalized content in its LF form or its CRLF form, nothing else. */
function rawForm(bytes: Buffer): "lf" | "crlf" | null {
  const content = normalize(bytes);
  if (bytes.equals(Buffer.from(content, "utf8"))) return "lf";
  if (bytes.equals(Buffer.from(content.replace(/\n/g, "\r\n"), "utf8"))) return "crlf";
  return null;
}

async function listFiles(relative: string): Promise<string[]> {
  const found: string[] = [];
  for (const entry of await fs.readdir(path.join(REPOSITORY, relative), { withFileTypes: true })) {
    const child = `${relative}/${entry.name}`;
    if (entry.isDirectory()) found.push(...await listFiles(child));
    else found.push(child);
  }
  return found;
}

test("frozen files match the committed freeze register (line-ending normalized sha256) and their raw bytes are an LF or CRLF form of that content", async () => {
  const register = await readRegister();
  const required = ["workflow-definition.json", "server/src/generated/workflowDefinition.generated.ts", "server/src/services/orchestrator.ts",
    "docs/autophysicist_workflow_prompts.txt", "docs/v4-manual-research-protocol-catalog.txt"];
  for (const file of required) assert.ok(register.files.some(entry => entry.path === file), `${file} is registered`);
  const changed: string[] = [];
  const rawChanged: string[] = [];
  for (const entry of register.files) {
    const bytes = await fs.readFile(path.join(REPOSITORY, entry.path));
    const actual = lfSha256(bytes);
    if (actual !== entry.lfSha256) changed.push(`${entry.path}: ${actual}`);
    if (!rawForm(bytes)) rawChanged.push(entry.path);
  }
  assert.deepEqual(changed, [], "frozen objects changed; modifying them needs a separate authorization, legacy regression and a register update");
  assert.deepEqual(rawChanged, [], "raw bytes differ from both checkout forms (BOM, CR-only or mixed line endings)");
  const definition = await fs.readFile(path.join(REPOSITORY, "workflow-definition.json"));
  assert.ok([PINNED.workflowDefinitionM0RawSha256, PINNED.workflowDefinitionLfSha256].includes(sha256(definition)),
    "workflow-definition.json is byte for byte its M0 CRLF form or its LF form");
});

test("the raw-form check detects a BOM, CR-only and mixed line endings (self-test)", () => {
  assert.equal(rawForm(Buffer.from("a\nb\n")), "lf");
  assert.equal(rawForm(Buffer.from("a\r\nb\r\n")), "crlf");
  for (const damaged of ["\uFEFFa\nb\n", "a\rb\r", "a\r\nb\n"]) assert.equal(rawForm(Buffer.from(damaged)), null, JSON.stringify(damaged));
});

test("the committed register keeps its pinned values (regenerating it after a change to a frozen object fails here)", async () => {
  const register = await readRegister();
  const digest = sha256(register.files.map(entry => `${entry.path}\t${entry.lfSha256}\n`).sort().join(""));
  assert.equal(register.files.length, PINNED.fileCount);
  assert.equal(digest, PINNED.registerDigest);
  assert.equal(register.forwardWorkflowSha256, PINNED.forwardWorkflowSha256);
  assert.equal(register.serverSrcV4FileCount, PINNED.serverSrcV4FileCount);
  assert.equal(register.files.find(entry => entry.path === "workflow-definition.json")?.lfSha256, PINNED.workflowDefinitionLfSha256);
  // Cross-check with the M0 register when the ignored evidence directory is present (it is on the implementation machine).
  const m0Path = path.join(REPOSITORY, "output/lightweight-impl/M0/freeze-register.json");
  if (existsSync(m0Path)) {
    const m0 = JSON.parse(await fs.readFile(m0Path, "utf8")) as { forwardWorkflowSha256: string; files: { path: string; lfSha256: string }[] };
    assert.equal(m0.forwardWorkflowSha256, PINNED.forwardWorkflowSha256);
    for (const entry of m0.files) {
      const expected = entry.path === "docs/v4-manual-research-protocol-catalog.txt" ? PINNED.catalogueM0LfSha256 : register.files.find(file => file.path === entry.path)?.lfSha256;
      assert.equal(entry.lfSha256, expected, `${entry.path} agrees with M0`);
    }
  }
  const m0Listing = path.join(REPOSITORY, "output/lightweight-impl/M0/frozen-server-src-v4.tsv");
  if (existsSync(m0Listing)) {
    const rows = (await fs.readFile(m0Listing, "utf8")).split(/\r?\n/).filter(Boolean).map(line => line.split("\t"));
    assert.equal(rows.length, PINNED.serverSrcV4FileCount);
    for (const [file, , , lf] of rows) assert.equal(register.files.find(entry => entry.path === file)?.lfSha256, lf, `${file} agrees with the M0 listing`);
  }
});

test("server/src/v4 has exactly the registered files: none added, none removed", async () => {
  const register = await readRegister();
  const registered = register.files.map(entry => entry.path).filter(file => file.startsWith("server/src/v4/")).sort();
  assert.equal(registered.length, register.serverSrcV4FileCount);
  assert.deepEqual((await listFiles("server/src/v4")).sort(), registered);
});

test("the forwardWorkflow section of workflow-definition.json keeps its registered hash", async () => {
  const register = await readRegister();
  const definition = JSON.parse((await fs.readFile(path.join(REPOSITORY, "workflow-definition.json"), "utf8")).replace(/^\uFEFF/, "")) as { forwardWorkflow: unknown };
  assert.equal(createHash("sha256").update(JSON.stringify(definition.forwardWorkflow)).digest("hex"), register.forwardWorkflowSha256);
});
