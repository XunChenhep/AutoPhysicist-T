// Scripted provider for the lightweight engine: it returns raw text only (never pre-split
// content), so every answer reaches a stage through the engine's single delivery entry point.
// Adapted from the v5 test helper server/tests/helpers/v5FakeProvider.ts.
import type { LightweightProvider, ProviderAnswer, ProviderRequest } from "../../../src/lightweight/types.js";

export const SYNTHETIC = "SYNTHETIC LIGHTWEIGHT ENGINE FIXTURE - NOT RESEARCH";

export function syntheticText(stageId: string, callId: string): string {
  return `${SYNTHETIC}\n\n# ${stageId}\n\nOffline engine fixture for call ${callId}; no scientific content.\n`;
}

export function syntheticAnswer(request: Pick<ProviderRequest, "stageId" | "callId">): ProviderAnswer {
  return { text: syntheticText(request.stageId, request.callId), finishReason: "stop", usage: { inputTokens: 1, outputTokens: 1 } };
}

export type Script = (request: ProviderRequest, callNumber: number) => ProviderAnswer | Promise<ProviderAnswer>;

export class ScriptedProvider implements LightweightProvider {
  readonly requests: ProviderRequest[] = [];
  script?: Script;
  constructor(script?: Script) { this.script = script; }
  get count(): number { return this.requests.length; }
  get callIds(): string[] { return this.requests.map(request => request.callId); }
  async send(request: ProviderRequest): Promise<ProviderAnswer> {
    this.requests.push(request);
    return this.script ? this.script(request, this.requests.length) : syntheticAnswer(request);
  }
}

export function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason: unknown) => void;
  const promise = new Promise<T>((resolvePromise, rejectPromise) => { resolve = resolvePromise; reject = rejectPromise; });
  return { promise, resolve, reject };
}

/** Resolves when the predicate holds; polls briefly and fails after the timeout. */
export async function waitFor(predicate: () => boolean | Promise<boolean>, timeoutMs = 5_000): Promise<void> {
  const started = Date.now();
  while (!await predicate()) {
    if (Date.now() - started > timeoutMs) throw new Error("Timed out waiting for the expected engine state.");
    await new Promise(resolve => setTimeout(resolve, 5));
  }
}
