import { createHash } from "node:crypto";
import { buildSourceLabContext, sourceLabResultForRequest, SOURCE_LAB_PROTOCOL_ID, sourceLabProtocol } from "./sourceLabProtocol.js";
import type { V4Provider, V4ProviderRequest } from "./types.js";

/** Fixed offline fixture author only. No network, hidden retry, real-paper inference or old-mock fallback. */
export class V4SourceLabProvider implements V4Provider {
  readonly mode = "simulation" as const;
  async complete(request: V4ProviderRequest): Promise<string> {
    const input = request.preparedInput;
    if (!input || input.protocolId !== SOURCE_LAB_PROTOCOL_ID || input.protocolSha256 !== sourceLabProtocol.definitionSha256
      || input.promptSha256 !== createHash("sha256").update(input.prompt, "utf8").digest("hex"))
      throw new Error("Source Lab provider requires an exact bound offline prepared request.");
    if (request.stageId === "reference_intake") throw new Error("Reference Intake is mechanical and must not dispatch a provider request.");
    const context = buildSourceLabContext(request);
    if (context.seed.scenario === "ledger_format_once" && request.stageId === "source_formula_ledger" && request.kind === "author")
      return '{"schemaVersion":"autophysicist-v4-stage-result-v1","fixtureFailure":"one deliberately truncated transport example"';
    return JSON.stringify(sourceLabResultForRequest(request));
  }
}
