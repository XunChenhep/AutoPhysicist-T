// Offline fixtures of the source tools (M7): an injected transport that answers by URL and records every
// request with the virtual time it was sent at, a virtual clock for the arXiv queue and the backoff, and
// synthetic provider responses and archives. No real network: tests that use these import the deny-network
// shim (server/tests/offline-audit/deny-network.mjs), and every response here is constructed bytes.
import { gzipSync } from "node:zlib";
import path from "node:path";
import type { TestContext } from "node:test";
import { SourceTools, type SourceToolsOptions } from "../../../src/lightweight/tools/sources.js";
import { RequestSpacing, type ToolClock } from "../../../src/lightweight/tools/spacing.js";
import type { ToolOperation, ToolResult } from "../../../src/lightweight/toolRounds.js";
import type { ToolName } from "../../../src/lightweight/toolRequests.js";
import { tempDirectory } from "./taskFixture.js";

export const FIXTURE = "SYNTHETIC SOURCE-TOOL FIXTURE - NOT RESEARCH";

/** A virtual clock: sleeping advances time at once (an aborted sleep rejects), so spacing and backoff are measured, never waited for. */
export class VirtualClock implements ToolClock {
  time = 0;
  readonly sleeps: number[] = [];
  now(): number { return this.time; }
  async sleep(ms: number, signal: AbortSignal): Promise<void> {
    signal.throwIfAborted();
    this.sleeps.push(ms);
    this.time += ms;
  }
}

export interface Answer { status?: number; body?: string | Buffer; headers?: Record<string, string>; hang?: boolean; throws?: string }

/** An injected transport: answers by URL through a script, and records each request with its virtual time. */
export class FixtureTransport {
  readonly calls: { url: string; at: number }[] = [];
  constructor(private readonly clock: VirtualClock, public script: (url: string, number: number) => Answer | Promise<Answer>) {}
  get count(): number { return this.calls.length; }
  readonly fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input);
    this.calls.push({ url, at: this.clock.now() });
    const answer = await this.script(url, this.calls.length);
    if (answer.throws) throw new Error(answer.throws);
    if (answer.hang) {
      await new Promise<void>((_resolve, reject) => {
        const signal = init?.signal;
        if (signal?.aborted) { reject(signal.reason); return; }
        signal?.addEventListener("abort", () => reject(signal.reason), { once: true });
      });
    }
    const body = answer.body === undefined ? "" : typeof answer.body === "string" ? answer.body : new Uint8Array(answer.body);
    return new Response(body, { status: answer.status ?? 200, headers: answer.headers ?? {} });
  }) as typeof fetch;
}

export function atomFeed(entries: { id: string; title: string; summary?: string }[], total = entries.length): string {
  const items = entries.map(entry => `<entry><id>https://arxiv.org/abs/${entry.id}</id><title>${entry.title}</title><summary>${entry.summary ?? ""}</summary></entry>`).join("");
  return `<?xml version="1.0"?><feed xmlns="http://www.w3.org/2005/Atom" xmlns:opensearch="http://a9.com/-/spec/opensearch/1.1/"><opensearch:totalResults>${total}</opensearch:totalResults>${items}</feed>`;
}

export function inspireJson(hits: { id: string; title: string; abstract?: string; eprint?: string; doi?: string }[], total = hits.length): string {
  return JSON.stringify({ hits: { total, hits: hits.map(hit => ({ id: hit.id, metadata: { control_number: Number(hit.id), titles: [{ title: hit.title }],
    ...(hit.abstract ? { abstracts: [{ value: hit.abstract }] } : {}), ...(hit.eprint ? { arxiv_eprints: [{ value: hit.eprint }] } : {}), ...(hit.doi ? { dois: [{ value: hit.doi }] } : {}) } })) } });
}

export function tar(entries: { name: string; content: string | Buffer; type?: string }[]): Buffer {
  return Buffer.concat([...entries.flatMap(entry => {
    const data = Buffer.from(entry.content), header = Buffer.alloc(512);
    header.write(entry.name, 0, 100); header.write(data.length.toString(8).padStart(11, "0") + "\0", 124, 12); header.fill(32, 148, 156);
    header.write(entry.type ?? "0", 156, 1); header.write("ustar\0", 257, 6);
    header.write(header.reduce((sum, byte) => sum + byte, 0).toString(8).padStart(6, "0") + "\0 ", 148, 8);
    return [header, data, Buffer.alloc((512 - data.length % 512) % 512)];
  }), Buffer.alloc(1024)]);
}

/** A gzipped TeX source archive: a main file, an input file, a figure (not decoded) and an unsafe member (refused). */
export function sourceArchive(marker = FIXTURE): Buffer {
  return gzipSync(tar([
    { name: "main.tex", content: `\\documentclass{article}\n% ${marker}\n\\begin{document}\n\\input{sections/intro}\n$E = mc^2$\n\\end{document}\n` },
    { name: "sections/intro.tex", content: `\\section{Introduction}\n${marker} introduction line.\n` },
    { name: "figure.png", content: Buffer.from([0x89, 0x50, 0x4e, 0x47, 0, 1, 2]) },
    { name: "../../outside.txt", content: "must not be extracted" },
  ]));
}

export const fakePdfExtractor = (pages: string[]) => ({ version: "injected-test-pdf-v1", extract: async () => pages.map((text, index) => ({ pageNumber: index + 1, text })) });

export interface ToolsFixture {
  tools: SourceTools;
  transport: FixtureTransport;
  clock: VirtualClock;
  cacheRoot: string;
  /** Runs one operation of a task directory (model by default). */
  run(taskRoot: string, tool: ToolName, params: Record<string, unknown>, options?: { opId?: string; requestedBy?: "model" | "user"; signal?: AbortSignal }): Promise<ToolResult>;
}

let opCounter = 0;
/** Source tools over an injected transport, a virtual clock and a temporary cache. */
export async function toolsFixture(t: TestContext, script: (url: string, number: number) => Answer | Promise<Answer>, options: Partial<SourceToolsOptions> & { cacheRoot?: string | null } = {}): Promise<ToolsFixture> {
  const clock = new VirtualClock();
  const transport = new FixtureTransport(clock, script);
  const cacheRoot = options.cacheRoot === undefined ? path.join(await tempDirectory(t), "cache") : options.cacheRoot;
  const tools = new SourceTools({ fetch: transport.fetch, clock, arxivSpacing: new RequestSpacing(3000, clock), ...options, cacheRoot });
  const run = (taskRoot: string, tool: ToolName, params: Record<string, unknown>, extra: { opId?: string; requestedBy?: "model" | "user"; signal?: AbortSignal } = {}) => {
    const opId = extra.opId ?? `call-00000000-0000-4000-8000-${String(++opCounter).padStart(12, "0")}-op-01`;
    const operation: ToolOperation = { opId, callId: opId.replace(/-op-\d+$/, ""), stageId: "reference_intake", position: 1, tool, params, taskRoot,
      signal: extra.signal ?? new AbortController().signal, requestedBy: extra.requestedBy ?? "model" };
    return tools.execute(operation);
  };
  return { tools, transport, clock, cacheRoot: cacheRoot ?? "", run };
}
