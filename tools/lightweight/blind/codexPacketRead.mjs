// Codex channel v1: the only author tool is a whole-file, registered-packet reader.
// No shell, directory listing, search, write, network or application tool is exposed.
import { promises as fs } from "node:fs";
import path from "node:path";
import readline from "node:readline";
import { fileURLToPath } from "node:url";
import { ensure, readRegular, samePath, sha256, within } from "./common.mjs";

export const CODEX_READ_TOOL = "mcp__ap_packet__read_packet";

export async function packetReader(manifest) {
  const root = path.resolve(manifest.packetDir);
  ensure((await fs.lstat(root)).isDirectory() && !(await fs.lstat(root)).isSymbolicLink(), "CODEX_PACKET_LINK", "The packet root must be a real directory.");
  ensure(samePath(await fs.realpath(root), root), "CODEX_PACKET_LINK", "The packet's ancestors must not redirect the reader.");
  const registered = new Map();
  for (const [name, identity] of Object.entries(manifest.files ?? {})) {
    ensure(/^(?:[A-Za-z0-9_.-]+\/)*[A-Za-z0-9_.-]+$/.test(name) && !name.split("/").includes(".."), "CODEX_PACKET_NAME", "Invalid registered packet name.");
    const file = path.resolve(root, ...name.split("/"));
    ensure(within(root, file, { allowRoot: false }), "CODEX_PACKET_NAME", "Registered file is outside the packet.");
    ensure(samePath(await fs.realpath(file), file), "CODEX_PACKET_LINK", "A registered file or its parent redirects the reader.");
    const bytes = await readRegular(file);
    ensure(bytes.length === identity.bytes && sha256(bytes) === identity.sha256 && Buffer.from(bytes.toString("utf8"), "utf8").equals(bytes), "CODEX_PACKET_CHANGED", "Registered packet bytes changed or are not UTF-8.");
    registered.set(name, { bytes, sha256: identity.sha256 });
  }
  ensure(registered.has("INSTRUCTION.txt") && registered.has("INDEX.txt") && registered.has("request.txt"), "CODEX_PACKET_INCOMPLETE", "The registered packet is incomplete.");
  return async input => {
    ensure(input && Object.keys(input).length === 1 && typeof input.file_name === "string" && registered.has(input.file_name), "CODEX_UNREGISTERED_READ", "read_packet takes exactly one registered file_name, not a path or query.");
    const entry = registered.get(input.file_name);
    // Recheck the current file. A later change is refused, not served from an old cache.
    const file = path.resolve(root, ...input.file_name.split("/"));
    ensure(samePath(await fs.realpath(file), file), "CODEX_PACKET_LINK", "The registered file now redirects the reader.");
    const bytes = await readRegular(file);
    ensure(bytes.equals(entry.bytes), "CODEX_PACKET_CHANGED", "The registered file changed after reader startup.");
    return { file_name: input.file_name, sha256: entry.sha256, bytes: bytes.length, text: bytes.toString("utf8") };
  };
}

export async function servePacket(manifestFile, input = process.stdin, output = process.stdout) {
  const read = await packetReader(JSON.parse((await readRegular(manifestFile)).toString("utf8")));
  const lines = readline.createInterface({ input, crlfDelay: Infinity });
  const reply = value => output.write(`${JSON.stringify(value)}\n`);
  for await (const line of lines) {
    let request;
    try { request = JSON.parse(line); } catch { reply({ jsonrpc: "2.0", id: null, error: { code: -32700, message: "Invalid JSON" } }); continue; }
    if (!Object.hasOwn(request, "id")) continue;
    try {
      let result;
      switch (request.method) {
        case "initialize":
          result = { protocolVersion: "2024-11-05", capabilities: { tools: {} }, serverInfo: { name: "ap_packet", version: "1.0.0" } }; break;
        case "ping": result = {}; break;
        case "tools/list":
          result = { tools: [{ name: "read_packet", description: "Read one registered packet file whole. No paths, search, execution or writes.", annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false }, inputSchema: { type: "object", properties: { file_name: { type: "string" } }, required: ["file_name"], additionalProperties: false } }] }; break;
        case "tools/call":
          ensure(request.params?.name === "read_packet", "CODEX_UNKNOWN_TOOL", "Unknown packet tool.");
          result = { content: [{ type: "text", text: JSON.stringify(await read(request.params.arguments)) }] }; break;
        case "resources/list": result = { resources: [] }; break;
        case "resources/templates/list": result = { resourceTemplates: [] }; break;
        case "prompts/list": result = { prompts: [] }; break;
        default: reply({ jsonrpc: "2.0", id: request.id, error: { code: -32601, message: "Unknown method" } }); continue;
      }
      reply({ jsonrpc: "2.0", id: request.id, result });
    } catch (error) {
      reply({ jsonrpc: "2.0", id: request.id, result: { isError: true, content: [{ type: "text", text: error.code ?? "CODEX_PACKET_READ_FAILED" }] } });
    }
  }
}

if (process.argv[1] && samePath(process.argv[1], fileURLToPath(import.meta.url))) {
  servePacket(process.argv[2]).catch(error => { process.stderr.write(`${error.code ?? "CODEX_PACKET_READ_FAILED"}\n`); process.exitCode = 1; });
}
