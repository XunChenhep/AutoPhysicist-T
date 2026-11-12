// Declared model limits of the lightweight flow (charter 5, 9.1, 11; implementation plan M4 item 4).
// The only limit the engine compares a request with is the one the user declared for that model in
// app-data/lightweight/model-limits.json. The file is empty by default, which means "not declared":
// the engine then adjusts materials only after the provider actually rejects a request for its
// length or the transport guard refuses it. The runtime model registry's uniformly rewritten
// capacity fields (contextWindowTokens, maxOutputTokens: 1,000,000 / 384,000) are never read.
//
// The comparison uses a local estimate to arrange materials (the shrink ladder in materials.ts,
// request.ts). The engine also checks a Final Report API follow-up offering tools against the
// declared limit after compaction and before dispatch.
import { promises as fs } from "node:fs";

/** Location under the application data root (app-data/). The service layer (M5) passes the absolute path. */
export const MODEL_LIMITS_RELATIVE_PATH = "lightweight/model-limits.json";

/**
 * model-limits.json:
 * { "schemaVersion": 1, "models": { "<model id>": { "inputTokens": 120000 } } }
 * inputTokens: the largest request (input) the model accepts, in tokens, as the user declares it.
 * contextTokens is read as the same value when inputTokens is not given.
 */
export interface DeclaredLimit { modelId: string; inputTokens: number }

export interface ModelLimitsReading {
  /** Declared limits by model id; empty when the file is absent, empty or declares nothing. */
  limits: ReadonlyMap<string, DeclaredLimit>;
  /** Problems found in the file (it is then read as far as it can be); never a reason to pause. */
  problems: string[];
}

export const NO_DECLARED_LIMITS: ModelLimitsReading = Object.freeze({ limits: new Map<string, DeclaredLimit>(), problems: [] });

const positive = (value: unknown): value is number => Number.isSafeInteger(value) && (value as number) > 0;
const isRecord = (value: unknown): value is Record<string, unknown> => Boolean(value) && typeof value === "object" && !Array.isArray(value);

/** Parses the text of model-limits.json. Empty text (or only whitespace) and {} declare nothing. */
export function parseModelLimits(text: string): ModelLimitsReading {
  const trimmed = text.trim(); // trim also removes a byte order mark (U+FEFF)
  if (!trimmed) return { limits: new Map(), problems: [] };
  let value: unknown;
  try { value = JSON.parse(trimmed); }
  catch (error) { return { limits: new Map(), problems: [`model-limits.json is not JSON (${error instanceof Error ? error.message : String(error)}); no limit is declared.`] }; }
  if (!isRecord(value)) return { limits: new Map(), problems: ["model-limits.json is not a JSON object; no limit is declared."] };
  const problems: string[] = [];
  if (value.schemaVersion !== undefined && value.schemaVersion !== 1) problems.push(`model-limits.json schemaVersion ${JSON.stringify(value.schemaVersion)} is not 1; the models it lists are read as schema 1.`);
  const limits = new Map<string, DeclaredLimit>();
  if (value.models === undefined) return { limits, problems };
  if (!isRecord(value.models)) return { limits, problems: [...problems, "model-limits.json models is not an object; no limit is declared."] };
  for (const [modelId, entry] of Object.entries(value.models)) {
    if (!isRecord(entry)) { problems.push(`model-limits.json models.${modelId} is not an object; it is not used.`); continue; }
    const tokens = entry.inputTokens ?? entry.contextTokens;
    if (!positive(tokens)) { problems.push(`model-limits.json models.${modelId} declares no positive integer inputTokens or contextTokens (received ${JSON.stringify(tokens)}); it is not used.`); continue; }
    limits.set(modelId, { modelId, inputTokens: tokens });
  }
  return { limits, problems };
}

/** Reads model-limits.json. An absent file declares nothing; a file that cannot be read declares nothing and says why. */
export async function readModelLimits(file: string): Promise<ModelLimitsReading> {
  let text: string;
  try { text = await fs.readFile(file, "utf8"); }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return { limits: new Map(), problems: [] };
    return { limits: new Map(), problems: [`model-limits.json could not be read (${error instanceof Error ? error.message : String(error)}); no limit is declared.`] };
  }
  return parseModelLimits(text);
}

/** ASCII letters of one run (a word, a command name, an identifier) that the local estimate counts as one token. */
export const LETTERS_PER_TOKEN = 3;

/**
 * What the local estimate counts in a text; a run is a maximal sequence of one kind of character.
 * letterRunTokens: each run of ASCII letters, one token per LETTERS_PER_TOKEN letters rounded up (a single-letter
 * symbol costs a whole token); otherAscii: digits, punctuation, symbols, tabs, carriage returns and other control
 * characters, one token each; lineBreakRuns: each run of line feeds; spaceRuns: each run of two or more spaces (a
 * single space costs nothing: it goes with the word after it); nonAscii: each character outside ASCII (a code point).
 */
export interface TokenEstimateCounts {
  letterRunTokens: number;
  otherAscii: number;
  lineBreakRuns: number;
  spaceRuns: number;
  nonAscii: number;
}

/** Counts what the local estimate counts (TokenEstimateCounts). */
export function tokenEstimateCounts(text: string): TokenEstimateCounts {
  const counts: TokenEstimateCounts = { letterRunTokens: 0, otherAscii: 0, lineBreakRuns: 0, spaceRuns: 0, nonAscii: 0 };
  let letters = 0; // length of the current run of letters
  let spaces = 0; // length of the current run of spaces
  let lineBreaks = false; // inside a run of line feeds
  const endRuns = () => {
    if (letters) counts.letterRunTokens += Math.ceil(letters / LETTERS_PER_TOKEN);
    if (spaces > 1) counts.spaceRuns++;
    letters = 0;
    spaces = 0;
  };
  for (const char of text) {
    const code = char.charCodeAt(0);
    if ((code >= 65 && code <= 90) || (code >= 97 && code <= 122)) {
      if (spaces) endRuns();
      lineBreaks = false;
      letters++;
      continue;
    }
    if (code === 32) {
      if (letters) endRuns();
      lineBreaks = false;
      spaces++;
      continue;
    }
    endRuns();
    if (code === 10) {
      if (!lineBreaks) counts.lineBreakRuns++;
      lineBreaks = true;
      continue;
    }
    lineBreaks = false;
    if (code < 128) counts.otherAscii++;
    else counts.nonAscii++;
  }
  endRuns();
  return counts;
}

/** The local estimate from its counts: one token for each thing TokenEstimateCounts counts. */
export function estimateFromCounts(counts: TokenEstimateCounts): number {
  return counts.letterRunTokens + counts.otherAscii + counts.lineBreakRuns + counts.spaceRuns + counts.nonAscii;
}

/**
 * Local token estimate of a request text, used only to arrange how materials are provided against a declared
 * limit (TokenEstimateCounts says what it counts). It is never a reason to refuse, withhold or pause a request.
 * It aims at the count of the request text alone by the most token-dense tokenizer this application is known to be
 * used with (Claude's, which counted M9's requests at 1.17-1.36 times the GPT-2 BPE): not below it, and not far above
 * it, for English prose as for TeX, BibTeX, listings and hex. Calibration (M9 review G6; implementation log, E9 and the
 * G6 fix; tools.m9OtherFlow.test.ts): on the text of M9's ten requests, whose Claude count is derived from the blind
 * author's context less what the device adds around a request (line-number prefixes, 2-4 tokens a line; 10-50 tokens a
 * Read), the estimate is 1.04-1.22 times the highest count the derivation allows and at most 1.17 times the lowest
 * (1.28 for req-0001, mostly prose); on English prose it is 1.38-1.67 times the GPT-2 count, 1.0-1.3 times the Claude
 * count req-0001 implies. A tokenizer that counts fewer tokens than Claude's is overestimated by that much more.
 * Earlier the estimate was one token per four ASCII characters (M4), then per two (M9, batch other-flow): two was set
 * on the device's measurements, device overhead included, and doubled English prose.
 */
export function estimateTokens(text: string): number {
  return estimateFromCounts(tokenEstimateCounts(text));
}
