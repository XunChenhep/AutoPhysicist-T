import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";

/** Human-authored text has no measured model token usage. Do not invent zero counts or byte estimates. */
export function humanRelayCompletion({ id, model, text, nowMs = Date.now(), finishReason = "stop" }) {
  return {
    id,
    object: "chat.completion",
    created: Math.floor(nowMs / 1000),
    model,
    choices: [{ index: 0, message: { role: "assistant", content: text }, finish_reason: finishReason === "length" ? "length" : "stop" }],
  };
}

// ---- finish-reason sidecar -----------------------------------------------------------------------
//
// The owner consented on 2026-09-26 to implementation plan section 7 row 6: an opt-in switch, off by
// default and turned on only for blind instances (tools/lightweight/blind/prepare-run.mjs writes it into
// the service config), with which a response may be returned with finish_reason "length". The blind
// harness decides it (docs/lightweight/blind-procedure.md section 5): it writes outbox/resp-<id>.finish.json
// whole, and only then links outbox/resp-<id>.txt, so the relay, which reads a response only once it is
// stable, always finds the sidecar of that response. With the switch off the relay never reads or moves a
// sidecar and every completion is the one it always returned (finish_reason "stop"). With it on, a
// missing sidecar, or one that is not exactly of this schema, for this request and these response bytes
// (unknown or malformed), leaves "stop"; a sidecar that was read is moved to done/ beside the response.

export const FINISH_REASON_SIDECAR_ENV = "AP_LIVE_RELAY_FINISH_REASON_SIDECAR";
export const FINISH_REASON_SIDECAR_OPTION = "finish-reason-sidecar";
export const FINISH_REASON_SIDECAR_SCHEMA = "live-relay-finish-reason-v1";
export const FINISH_REASON_SIDECAR_MAX_BYTES = 4096;
const SIDECAR_KEYS = Object.freeze(["finishReason", "requestId", "responseSha256", "schemaVersion"]);

/** The sidecar of relay request <id>: resp-<id>.finish.json (the relay's request and archive patterns do not match it). */
export const finishReasonSidecarName = (id) => `resp-${id}.finish.json`;

/**
 * The --finish-reason-sidecar option: undefined when absent, true for the bare flag (it never takes the next
 * argument as its value), or the text after "=". A bare flag followed by an argument that is not an option
 * ("--finish-reason-sidecar off") is refused (post-M8 review): the relay's other options take a value after a
 * space and it ignores arguments it does not know, so that spelling would otherwise turn the switch on.
 */
export function finishReasonSidecarOption(argv = process.argv) {
  const flag = `--${FINISH_REASON_SIDECAR_OPTION}`;
  const prefix = `${flag}=`;
  const inline = argv.find((entry) => entry.startsWith(prefix));
  if (inline) return inline.slice(prefix.length);
  const index = argv.indexOf(flag);
  if (index < 0) return undefined;
  const following = argv[index + 1];
  if (following !== undefined && !String(following).startsWith("--")) {
    throw new Error(`${flag} takes its value after "=" (${flag}=on|off; the bare flag is on); the argument after it, ${JSON.stringify(following)}, is not its value`);
  }
  return true;
}

function switchValue(value, name) {
  if (value === true || value === false) return value;
  const normalized = typeof value === "string" ? value.trim().toLowerCase() : "";
  if (["1", "true", "yes", "on"].includes(normalized)) return true;
  if (["0", "false", "no", "off"].includes(normalized)) return false;
  throw new Error(`${name} must be on or off (1/0, true/false, yes/no); received ${JSON.stringify(value)}`);
}

/**
 * Whether the switch is on: the command-line option wins over the environment; neither (or an empty
 * environment value) is off. An invalid value is refused, so a relay never starts with an unintended setting.
 */
export function resolveFinishReasonSidecarConfig(environment = {}, option = undefined) {
  if (option !== undefined) return Object.freeze({ enabled: switchValue(option, `--${FINISH_REASON_SIDECAR_OPTION}`), source: "option" });
  const value = environment[FINISH_REASON_SIDECAR_ENV];
  if (value === undefined || value === null || value === "") return Object.freeze({ enabled: false, source: "default" });
  return Object.freeze({ enabled: switchValue(value, FINISH_REASON_SIDECAR_ENV), source: "environment" });
}

const ignoredSidecar = (reason) => ({ finishReason: "stop", sidecar: "ignored", reason });

/**
 * The finish reason of response <id> (text: the response as the relay read it) by its sidecar in the outbox:
 * "length" only for a regular file of at most FINISH_REASON_SIDECAR_MAX_BYTES holding exactly
 * {schemaVersion, requestId, finishReason: "length", responseSha256} of this schema, this request id and the
 * sha256 of these response bytes (UTF-8); any other file is ignored ("stop", with the reason); none is "absent".
 */
export function readFinishReasonSidecar({ outbox, id, text }) {
  const file = path.join(outbox, finishReasonSidecarName(id));
  let info;
  try { info = fs.lstatSync(file); } catch (error) {
    if (error?.code === "ENOENT") return { finishReason: "stop", sidecar: "absent" };
    return ignoredSidecar(`it cannot be read (${error?.code ?? error})`);
  }
  if (!info.isFile()) return ignoredSidecar("it is not a regular file");
  if (info.size > FINISH_REASON_SIDECAR_MAX_BYTES) return ignoredSidecar(`it is larger than ${FINISH_REASON_SIDECAR_MAX_BYTES} bytes`);
  let value;
  try { value = JSON.parse(fs.readFileSync(file, "utf8")); } catch (error) {
    return ignoredSidecar(error instanceof SyntaxError ? "it is not JSON" : `it cannot be read (${error?.code ?? error})`);
  }
  if (!value || typeof value !== "object" || Array.isArray(value)) return ignoredSidecar("it is not a JSON object");
  const keys = Object.keys(value).sort();
  if (keys.length !== SIDECAR_KEYS.length || keys.some((key, index) => key !== SIDECAR_KEYS[index])) {
    return ignoredSidecar(`its keys are ${JSON.stringify(keys)}, not exactly ${JSON.stringify(SIDECAR_KEYS)}`);
  }
  if (value.schemaVersion !== FINISH_REASON_SIDECAR_SCHEMA) return ignoredSidecar(`its schema is ${JSON.stringify(value.schemaVersion)}`);
  if (value.requestId !== String(id)) return ignoredSidecar(`it names request ${JSON.stringify(value.requestId)}`);
  if (value.finishReason !== "length") return ignoredSidecar(`it names finish reason ${JSON.stringify(value.finishReason)}`);
  const digest = createHash("sha256").update(Buffer.from(String(text), "utf8")).digest("hex");
  if (value.responseSha256 !== digest) return ignoredSidecar("it names other response bytes");
  return { finishReason: "length", sidecar: "applied" };
}

/** Moves the sidecar of response <id> from the outbox to done/; never replaces a file there (it is then left in the outbox). */
export function archiveFinishReasonSidecar({ outbox, done, id }) {
  const name = finishReasonSidecarName(id);
  const source = path.join(outbox, name), target = path.join(done, name);
  if (!fs.existsSync(source)) return { archived: false, reason: "absent" };
  if (fs.existsSync(target)) return { archived: false, reason: `done/${name} already exists` };
  try {
    fs.renameSync(source, target);
    return { archived: true };
  } catch (error) {
    return { archived: false, reason: `it could not be moved (${error?.code ?? error})` };
  }
}
