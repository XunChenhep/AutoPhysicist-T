// Deterministic presentation renderer for model-authored source-authority JSON.
//
// The JSON value remains the scientific authority. This module only turns that
// value into a readable LaTeX document. Arbitrary strings are rendered as literal
// text; explicitly delimited Digest math and identified Ledger math fields may
// use the same closed math allow-list. Formula Ledger sourceExactTex gets an optional
// non-authoritative display preview only after a strict local math allow-list;
// the byte-faithful value is always retained in the document as inert literal
// text. This keeps presentation failures from becoming an additional
// model-authoring task and makes the renderer safe for weak or adversarial
// accepted JSON.
//
// Both documents are mechanical projections: every accepted field is printed,
// known fields under fixed reader-facing headings and unknown fields under
// "Additional accepted fields" through the generic literal field renderer. The
// renderer never adds, removes, rewrites, or reinterprets scientific content;
// abbreviated identifiers in the Ledger body are mapped back to their complete
// form in an appendix, and counts in the "At a glance" tables are mechanical.

import { createWriteStream, promises as fs } from "node:fs";
import { createHash } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import { spawn } from "node:child_process";
import os from "node:os";
import path from "node:path";
import PDFDocument from "pdfkit";
import { IDEA_ASSESSMENT_BINDING } from "../v4/ideaAssessmentPolicy.js";
import type { IdeaPresentationContext } from "../v4/ideaPresentationContext.js";
import { renderIdeaReaderBody } from "./ideaReaderPresentation.js";
import { dataReaderContextMatchesArtifact, type DataPresentationContext } from "../v4/dataPresentationContext.js";
import { renderDataReaderBody } from "./dataReaderPresentation.js";
import { synthesisPresentationAuthorResponse, synthesisReaderContextMatchesArtifact, type SynthesisPresentationContext } from "../v4/synthesisPresentationContext.js";

export type SourceAuthorityArtifactKind = "source_digest" | "source_formula_ledger";
export type SourceAuthorityPdfRenderer =
  | "latex_compile_ladder-v1"
  | "source_authority_canonical_tex_compile_ladder-v1"
  | "source_authority_nopreview_tex_compile_ladder-v1"
  | "source_authority_json_pdfkit-v1";

/**
 * Formula preview mode of the deterministic renderer. "whitelist" (default)
 * shows a display preview for every sourceExactTex value that passes the closed
 * local allow-list; "off" prints the omitted-preview notice at every preview
 * position instead. The literal transcriptions are identical in both modes.
 */
export type SourceFormulaPreviewMode = "whitelist" | "off";

export interface SourceAuthorityRenderOptions {
  /** Frozen, caller-verified directory and bibliographic display binding. */
  ideaContext?: IdeaPresentationContext;
  /** Exact accepted Data attempt and frozen input directory; no inferred reading. */
  dataContext?: DataPresentationContext;
  /** Exact recorded failed Evidence Synthesis; no scientific acceptance implied. */
  synthesisContext?: SynthesisPresentationContext;
  formulaPreviews?: SourceFormulaPreviewMode;
  /** Trusted source binding is checked by the caller; expanded text still goes
   * through the same closed math grammar, never directly into the TeX document. */
  sourceFormulaPreviews?: ReadonlyMap<string, { sourceExactTex: string; previewTex: string | undefined }>;
  /** Exact, caller-verified external-evidence metadata; never an author rewrite. */
  literatureReferences?: ReadonlyMap<string, { title?: string; authors?: readonly string[]; year?: string; url?: string; issue?: string }>;
}

export const SOURCE_AUTHORITY_PRESENTATION_BINDING_VERSION =
  "autophysicist-source-presentation-binding-v1";
export const SOURCE_AUTHORITY_TEX_RENDERER_VERSION =
  "local_deterministic_json_to_tex-v14";
const COMPATIBLE_SOURCE_AUTHORITY_TEX_RENDERER_VERSIONS = new Set([
  SOURCE_AUTHORITY_TEX_RENDERER_VERSION,
  "local_deterministic_json_to_tex-v13",
  "local_deterministic_json_to_tex-v12",
  "local_deterministic_json_to_tex-v11",
  "local_deterministic_json_to_tex-v10",
  "local_deterministic_json_to_tex-v9",
  "local_deterministic_json_to_tex-v8",
  "local_deterministic_json_to_tex-v7",
  "local_deterministic_json_to_tex-v6",
  "local_deterministic_json_to_tex-v5",
  "local_deterministic_json_to_tex-v4",
  "local_deterministic_json_to_tex-v3",
  "local_deterministic_json_to_tex-v2",
]);
const LEGACY_SOURCE_AUTHORITY_TEX_RENDERER_VERSION =
  "local_deterministic_json_to_tex-v1";

const SOURCE_AUTHORITY_CANONICAL_TEX_RENDERER: SourceAuthorityPdfRenderer =
  "source_authority_canonical_tex_compile_ladder-v1";
const SOURCE_AUTHORITY_NOPREVIEW_TEX_RENDERER: SourceAuthorityPdfRenderer =
  "source_authority_nopreview_tex_compile_ladder-v1";
const SOURCE_AUTHORITY_NOPREVIEW_FALLBACK_RUNG = "formula_previews_off";
const SOURCE_AUTHORITY_JSON_LISTING_FALLBACK_RUNG = "canonical_json_listing";
const SOURCE_AUTHORITY_LATEX_FALLBACK_REASON = "latex_compile_failed";
const SOURCE_AUTHORITY_NOPREVIEW_TEX_SUFFIX = ".nopreview.tex";

/**
 * Sibling path of the deterministic no-preview TeX variant that the compile
 * ladder writes next to the canonical TeX when the canonical bytes fail to
 * compile: `<name>.tex` -> `<name>.nopreview.tex`.
 */
export function sourceAuthorityNoPreviewTexPath(texPath: string): string {
  return `${String(texPath).replace(/\.tex$/i, "")}${SOURCE_AUTHORITY_NOPREVIEW_TEX_SUFFIX}`;
}

interface SourceAuthorityPresentationFileInput {
  actualPath: string;
  canonicalPath: string;
}

export interface SourceAuthorityPresentationBindingInput {
  bindingPath: string;
  artifactKind: SourceAuthorityArtifactKind;
  inputEvidenceSha256: string;
  sourceDigestInputFingerprint: string;
  canonicalJson: SourceAuthorityPresentationFileInput;
  tex: SourceAuthorityPresentationFileInput;
  pdf: SourceAuthorityPresentationFileInput;
  pdfRenderer: SourceAuthorityPdfRenderer;
  /**
   * The TeX file that was actually compiled when it differs from the canonical
   * TeX (the no-preview ladder rung). Required for
   * "source_authority_nopreview_tex_compile_ladder-v1"; ignored otherwise.
   */
  compiledTex?: SourceAuthorityPresentationFileInput;
}

const SOURCE_AUTHORITY_TITLES: Record<SourceAuthorityArtifactKind, string> = {
  source_digest: "Source Digest",
  source_formula_ledger: "Source Formula Ledger",
};

/** Display semantics only: identifying this schema never confers scientific authority. */
function isRecordedSourceAssessment(value: unknown): boolean {
  return asRecord(value)?.schemaVersion === "v4-source-assessment-v1";
}
function sourceAuthorityPresentationNotice(value: unknown): string {
  return isRecordedSourceAssessment(value)
    ? "Deterministic presentation copy. The canonical JSON is the authoritative record, not scientifically certified evidence. A complete source catalogue does not mean complete assessment. Omitted annotations remain unassessed; invalid annotations are quarantined. Scientific use requires subsequent evidence-bound derivation and review."
    : "Deterministic presentation copy. The accepted JSON is the scientific authority.";
}

const SOURCE_DIGEST_ROOT_ORDER = [
  "status",
  "conciseSummary",
  "sourceRepresentation",
  "physicalSystem",
  "mainQuestions",
  "sourceClaims",
  "reusableInputs",
  "formulaLedgerPriorities",
  "dataAndValidationAnchors",
  "limitationsAndUnknowns",
  "calibrationAndInferenceAudit",
  "coverage",
  "nextStage",
] as const;

const SOURCE_FORMULA_LEDGER_ROOT_ORDER = [
  "status",
  "sourceRepresentations",
  "coverage",
  "equations",
  "parametersAndQuantities",
  "statementsAndConstraints",
  "calibrationAndInferenceProvenance",
  "downstreamUseRules",
  "nextStage",
] as const;

const SAFE_TEXT_BREAK_INTERVAL = 48;
const MAX_RENDER_DEPTH = 24;
const MAX_SAFE_FORMULA_PREVIEW_CHARS = 20_000;

// Reader-facing prose keeps ordinary hyphenation. Only a whitespace-free token
// longer than this (identifiers, paths, URLs) receives explicit break points.
const LONG_TOKEN_BREAK_THRESHOLD = 40;
const LONG_TOKEN_SEPARATOR_MIN_RUN = 12;
const LONG_TOKEN_FORCED_BREAK_RUN = 32;
const LONG_TOKEN_SEPARATORS = new Set(["_", ":", "/", ".", "-", ",", ";", "=", "+"]);

const SAFE_SOURCE_FORMULA_OUTER_ENVIRONMENTS: Record<string, string> = {
  equation: "equation*",
  "equation*": "equation*",
  displaymath: "equation*",
  "double-dollar": "equation*",
  align: "align*",
  "align*": "align*",
  flalign: "flalign*",
  "flalign*": "flalign*",
  gather: "gather*",
  "gather*": "gather*",
  multline: "multline*",
  "multline*": "multline*",
  eqnarray: "eqnarray*",
  "eqnarray*": "eqnarray*",
};

// This is intentionally a grammar allow-list rather than a deny-list. A source
// formula that uses an unknown command remains fully visible in the literal
// transcription, but is not executed in the optional display preview.
const SAFE_SOURCE_FORMULA_CONTROL_WORDS = new Set([
  "begin", "end", "label", "tag", "tag*", "notag", "nonumber",
  "frac", "dfrac", "tfrac", "binom", "dbinom", "tbinom", "sqrt",
  // Non-executing legacy math typography, not arbitrary source definitions.
  "over", "rm", "cal", "scriptstyle", "scriptscriptstyle", "textstyle", "displaystyle", "indent",
  "left", "right", "middle", "big", "Big", "bigg", "Bigg",
  "bigl", "bigr", "Bigl", "Bigr", "biggl", "biggr", "Biggl", "Biggr",
  "mathrm", "mathbf", "mathit", "mathsf", "mathtt", "mathcal", "mathbb", "mathfrak",
  "operatorname", "text", "textrm", "textnormal", "mbox",
  "overline", "underline", "widehat", "widetilde", "hat", "bar", "vec", "dot", "ddot", "tilde",
  "partial", "nabla", "infty", "ell", "hbar", "imath", "jmath", "prime", "dag", "ddag", "S",
  "int", "iint", "iiint", "iiiint", "oint", "sum", "prod", "coprod", "lim", "limsup", "liminf",
  "sin", "cos", "tan", "cot", "sec", "csc", "sinh", "cosh", "tanh", "coth",
  "arcsin", "arccos", "arctan", "exp", "log", "ln", "det", "dim", "ker", "min", "max", "sup", "inf",
  "alpha", "beta", "gamma", "delta", "epsilon", "varepsilon", "zeta", "eta", "theta", "vartheta",
  "iota", "kappa", "lambda", "mu", "nu", "xi", "pi", "varpi", "rho", "varrho", "sigma", "varsigma",
  "tau", "upsilon", "phi", "varphi", "chi", "psi", "omega",
  "Gamma", "Delta", "Theta", "Lambda", "Xi", "Pi", "Sigma", "Upsilon", "Phi", "Psi", "Omega",
  "pm", "mp", "times", "div", "cdot", "ast", "star", "circ", "bullet", "oplus", "ominus", "otimes", "oslash",
  "cap", "cup", "sqcap", "sqcup", "vee", "wedge", "setminus", "wr",
  "le", "leq", "ge", "geq", "neq", "ne", "equiv", "sim", "simeq", "approx", "cong", "propto",
  "ll", "gg", "lesssim", "gtrsim", "prec", "succ", "preceq", "succeq", "subset", "supset", "subseteq", "supseteq", "in", "ni", "notin",
  "to", "mapsto", "rightarrow", "leftarrow", "leftrightarrow", "Rightarrow", "Leftarrow", "Leftrightarrow",
  "longrightarrow", "longleftarrow", "longleftrightarrow", "Longrightarrow", "Longleftarrow", "Longleftrightarrow",
  "uparrow", "downarrow", "updownarrow", "Uparrow", "Downarrow", "Updownarrow",
  "forall", "exists", "neg", "lnot", "land", "lor", "top", "bot", "vdash", "dashv", "models",
  "ldots", "cdots", "vdots", "ddots", "dots", "dotsc", "dotsb", "dotsm", "dotsi", "dotso",
  "quad", "qquad", "enspace", "thinspace", "negthinspace",
  "langle", "rangle", "lvert", "rvert", "lVert", "rVert", "vert", "Vert",
]);

const SAFE_SOURCE_FORMULA_CONTROL_SYMBOLS = new Set([
  "\\", ",", ";", ":", "!", " ", "{", "}", "%", "#", "_", "$", "&", "|", "/", ".", "-",
]);

/** Shared vocabulary only; callers must still validate environments and syntax. */
export function isKnownSafeSourceFormulaControl(control: string): boolean {
  return SAFE_SOURCE_FORMULA_CONTROL_WORDS.has(control) || SAFE_SOURCE_FORMULA_CONTROL_SYMBOLS.has(control);
}

const SAFE_SOURCE_FORMULA_SUBENVIRONMENTS = new Set([
  "aligned", "alignedat", "split", "cases", "array", "matrix", "pmatrix",
  "bmatrix", "Bmatrix", "vmatrix", "Vmatrix", "smallmatrix", "gathered",
]);

function sha256Bytes(value: Buffer): string {
  return createHash("sha256").update(value).digest("hex");
}

async function presentationFileDescriptor(input: SourceAuthorityPresentationFileInput): Promise<{
  path: string;
  sha256: string;
  byteLength: number;
}> {
  const bytes = await fs.readFile(input.actualPath);
  return {
    path: input.canonicalPath.replace(/\\/g, "/"),
    sha256: sha256Bytes(bytes),
    byteLength: bytes.byteLength,
  };
}

type SourceAuthorityPdfBoundInput = "tex" | "nopreview_tex" | "canonical_json";

function pdfBoundInputKind(renderer: SourceAuthorityPdfRenderer): SourceAuthorityPdfBoundInput {
  if (renderer === "latex_compile_ladder-v1" || renderer === SOURCE_AUTHORITY_CANONICAL_TEX_RENDERER) {
    return "tex";
  }
  if (renderer === SOURCE_AUTHORITY_NOPREVIEW_TEX_RENDERER) return "nopreview_tex";
  return "canonical_json";
}

/** Write a transport-only, non-recursive binding for one accepted Source JSON and its views. */
export async function writeSourceAuthorityPresentationBinding(
  input: SourceAuthorityPresentationBindingInput,
): Promise<Record<string, unknown>> {
  const boundInput = pdfBoundInputKind(input.pdfRenderer);
  if (boundInput === "nopreview_tex" && !input.compiledTex) {
    throw new Error(
      "A no-preview TeX compile binding requires the descriptor of the compiled no-preview TeX file.",
    );
  }
  const [canonicalJson, tex, pdf, compiledTex] = await Promise.all([
    presentationFileDescriptor(input.canonicalJson),
    presentationFileDescriptor(input.tex),
    presentationFileDescriptor(input.pdf),
    boundInput === "nopreview_tex" && input.compiledTex
      ? presentationFileDescriptor(input.compiledTex)
      : Promise.resolve(undefined),
  ]);
  const boundInputSha256 = boundInput === "tex"
    ? tex.sha256
    : boundInput === "nopreview_tex"
      ? compiledTex!.sha256
      : canonicalJson.sha256;
  const binding = {
    schemaVersion: SOURCE_AUTHORITY_PRESENTATION_BINDING_VERSION,
    authority: "transport-only",
    artifactKind: input.artifactKind,
    stage: SOURCE_AUTHORITY_TITLES[input.artifactKind],
    generatedAt: new Date().toISOString(),
    transport: "local_deterministic_render",
    inputEvidenceSha256: input.inputEvidenceSha256,
    sourceDigestInputFingerprint: input.sourceDigestInputFingerprint,
    canonicalJson,
    tex: {
      ...tex,
      renderer: SOURCE_AUTHORITY_TEX_RENDERER_VERSION,
    },
    ...(compiledTex
      ? {
          compiledTex: {
            ...compiledTex,
            renderer: SOURCE_AUTHORITY_TEX_RENDERER_VERSION,
            formulaPreviews: "off",
          },
        }
      : {}),
    pdf: {
      ...pdf,
      renderer: input.pdfRenderer,
      boundInput,
      boundInputSha256,
      ...(boundInput === "tex"
        ? {}
        : {
            fallbackFrom: SOURCE_AUTHORITY_CANONICAL_TEX_RENDERER,
            fallbackReasonCode: SOURCE_AUTHORITY_LATEX_FALLBACK_REASON,
            fallbackRung: boundInput === "nopreview_tex"
              ? SOURCE_AUTHORITY_NOPREVIEW_FALLBACK_RUNG
              : SOURCE_AUTHORITY_JSON_LISTING_FALLBACK_RUNG,
          }),
    },
  };
  await fs.mkdir(path.dirname(input.bindingPath), { recursive: true });
  await fs.writeFile(input.bindingPath, `${JSON.stringify(binding, null, 2)}\n`, "utf8");
  return binding;
}

function asBindingRecord(value: unknown): Record<string, unknown> | undefined {
  return value && typeof value === "object" && !Array.isArray(value)
    ? value as Record<string, unknown>
    : undefined;
}

/** Recompute every bound byte hash without interpreting scientific content. */
export async function validateSourceAuthorityPresentationBinding(
  input: SourceAuthorityPresentationBindingInput,
): Promise<string[]> {
  let binding: Record<string, unknown> | undefined;
  try {
    binding = asBindingRecord(JSON.parse(await fs.readFile(input.bindingPath, "utf8")));
  } catch (error) {
    return [`presentation binding is unreadable: ${error instanceof Error ? error.message : String(error)}`];
  }
  if (!binding) return ["presentation binding must be a JSON object"];

  const boundInputKind = pdfBoundInputKind(input.pdfRenderer);
  let expected: Awaited<ReturnType<typeof presentationFileDescriptor>>[];
  try {
    expected = await Promise.all([
      presentationFileDescriptor(input.canonicalJson),
      presentationFileDescriptor(input.tex),
      presentationFileDescriptor(input.pdf),
    ]);
  } catch (error) {
    return [`bound presentation file is unreadable: ${error instanceof Error ? error.message : String(error)}`];
  }
  const issues: string[] = [];
  let expectedCompiledTex: Awaited<ReturnType<typeof presentationFileDescriptor>> | undefined;
  if (boundInputKind === "nopreview_tex") {
    if (!input.compiledTex) {
      issues.push("the compiled no-preview TeX descriptor is required to validate this binding");
    } else {
      try {
        expectedCompiledTex = await presentationFileDescriptor(input.compiledTex);
      } catch (error) {
        issues.push(
          `compiled no-preview TeX file is unreadable: ${error instanceof Error ? error.message : String(error)}`,
        );
      }
    }
  }
  const canonicalJson = asBindingRecord(binding.canonicalJson);
  const tex = asBindingRecord(binding.tex);
  const pdf = asBindingRecord(binding.pdf);
  const compiledTex = asBindingRecord(binding.compiledTex);
  const compareFile = (
    label: string,
    received: Record<string, unknown> | undefined,
    expectedFile: { path: string; sha256: string; byteLength: number },
  ): void => {
    if (!received) {
      issues.push(`${label} binding must be an object`);
      return;
    }
    for (const field of ["path", "sha256", "byteLength"] as const) {
      if (received[field] !== expectedFile[field]) {
        issues.push(`${label}.${field} does not match the current bound file`);
      }
    }
  };

  if (binding.schemaVersion !== SOURCE_AUTHORITY_PRESENTATION_BINDING_VERSION) {
    issues.push("schemaVersion is not the current Source presentation binding version");
  }
  if (binding.authority !== "transport-only" || binding.transport !== "local_deterministic_render") {
    issues.push("presentation binding authority/transport is invalid");
  }
  if (binding.artifactKind !== input.artifactKind) issues.push("artifactKind does not match");
  if (binding.stage !== SOURCE_AUTHORITY_TITLES[input.artifactKind]) issues.push("stage does not match");
  if (binding.inputEvidenceSha256 !== input.inputEvidenceSha256) {
    issues.push("inputEvidenceSha256 does not match");
  }
  if (binding.sourceDigestInputFingerprint !== input.sourceDigestInputFingerprint) {
    issues.push("sourceDigestInputFingerprint does not match");
  }
  compareFile("canonicalJson", canonicalJson, expected[0]!);
  compareFile("tex", tex, expected[1]!);
  compareFile("pdf", pdf, expected[2]!);
  const permitsLegacyTexRenderer = input.pdfRenderer === "latex_compile_ladder-v1";
  if (
    !COMPATIBLE_SOURCE_AUTHORITY_TEX_RENDERER_VERSIONS.has(String(tex?.renderer ?? "")) &&
    !(permitsLegacyTexRenderer && tex?.renderer === LEGACY_SOURCE_AUTHORITY_TEX_RENDERER_VERSION)
  ) {
    issues.push("tex.renderer does not match the deterministic renderer version");
  }
  if (pdf?.renderer !== input.pdfRenderer) issues.push("pdf.renderer does not match");
  let expectedBoundHash: string | undefined;
  if (boundInputKind === "tex") {
    expectedBoundHash = expected[1]!.sha256;
  } else if (boundInputKind === "canonical_json") {
    expectedBoundHash = expected[0]!.sha256;
  } else if (expectedCompiledTex) {
    compareFile("compiledTex", compiledTex, expectedCompiledTex);
    if (
      !COMPATIBLE_SOURCE_AUTHORITY_TEX_RENDERER_VERSIONS.has(String(compiledTex?.renderer ?? "")) ||
      compiledTex?.formulaPreviews !== "off"
    ) {
      issues.push("compiledTex does not describe the deterministic no-preview renderer output");
    }
    expectedBoundHash = expectedCompiledTex.sha256;
  }
  if (
    pdf?.boundInput !== boundInputKind ||
    expectedBoundHash === undefined ||
    pdf?.boundInputSha256 !== expectedBoundHash
  ) {
    issues.push("pdf bound input does not match the actual rendering path");
  }
  if (input.pdfRenderer === "source_authority_json_pdfkit-v1") {
    if (
      !new Set([
        "latex_compile_ladder-v1",
        SOURCE_AUTHORITY_CANONICAL_TEX_RENDERER,
      ]).has(String(pdf?.fallbackFrom ?? "")) ||
      pdf?.fallbackReasonCode !== SOURCE_AUTHORITY_LATEX_FALLBACK_REASON
    ) {
      issues.push("PDFKit fallback provenance is incomplete");
    }
  } else if (boundInputKind === "nopreview_tex") {
    if (
      pdf?.fallbackFrom !== SOURCE_AUTHORITY_CANONICAL_TEX_RENDERER ||
      pdf?.fallbackReasonCode !== SOURCE_AUTHORITY_LATEX_FALLBACK_REASON ||
      pdf?.fallbackRung !== SOURCE_AUTHORITY_NOPREVIEW_FALLBACK_RUNG
    ) {
      issues.push("no-preview TeX compile provenance is incomplete");
    }
  } else if (pdf && ("fallbackFrom" in pdf || "fallbackReasonCode" in pdf || "fallbackRung" in pdf)) {
    issues.push("LaTeX-rendered PDF must not claim fallback provenance");
  }
  return issues;
}

interface RenderState {
  activeObjects: WeakSet<object>;
}

function unicodeCodePointLabel(character: string): string {
  const codePoint = character.codePointAt(0) ?? 0;
  return `[U+${codePoint.toString(16).toUpperCase().padStart(codePoint <= 0xffff ? 4 : 6, "0")}]`;
}

/** Portable literal Latin bibliography typography. These fixed accent commands
 * contain no caller-supplied TeX; unsupported scripts retain explicit carriers. */
function portableLatinCharacter(character: string): string | undefined {
  const letters: Record<string, string> = { "ß": "\\ss{}", "æ": "\\ae{}", "Æ": "\\AE{}", "œ": "\\oe{}", "Œ": "\\OE{}", "ø": "\\o{}", "Ø": "\\O{}", "ł": "\\l{}", "Ł": "\\L{}" };
  if (letters[character]) return letters[character];
  const [base, accent, extra] = Array.from(character.normalize("NFD"));
  const accents: Record<string, string> = { "\u0300": "`", "\u0301": "'", "\u0302": "^", "\u0303": "~", "\u0308": '"', "\u030a": "r", "\u0327": "c", "\u030c": "v", "\u0304": "=", "\u0306": "u", "\u0307": ".", "\u0328": "k" };
  return !extra && accent && /^[A-Za-z]$/.test(base ?? "") && accents[accent] ? `\\${accents[accent]}{${base}}` : undefined;
}

function encodeSafeTextCharacter(character: string): string {
  switch (character) {
    case "\\": return "\\textbackslash{}";
    case "{": return "\\{";
    case "}": return "\\}";
    case "$": return "\\$";
    case "&": return "\\&";
    case "#": return "\\#";
    case "%": return "\\%";
    case "_": return "\\_";
    case "~": return "\\textasciitilde{}";
    case "^": return "\\textasciicircum{}";
    case "\t": return "\\hspace*{2em}";
    case "“": return "\\textquotedblleft{}";
    case "”": return "\\textquotedblright{}";
    case "‘": return "\\textquoteleft{}";
    case "’": return "\\textquoteright{}";
    default: {
      const codePoint = character.codePointAt(0) ?? 0;
      if (codePoint >= 0x20 && codePoint <= 0x7e) {
        return character;
      }
      // Keep the generated .tex portable across XeLaTeX and pdfLaTeX. The
      // canonical JSON retains the exact Unicode string; the presentation copy
      // uses an unambiguous code-point carrier for characters whose availability
      // depends on the local TeX font installation.
      return portableLatinCharacter(character) ?? unicodeCodePointLabel(character);
    }
  }
}

/**
 * Escape an arbitrary model-authored string into executable-safe LaTeX text.
 * The result may be placed in ordinary text or a heading argument. No input
 * control sequence, comment marker, brace, or math delimiter can become active.
 */
export function escapeSourceAuthorityLatexText(value: string): string {
  const normalized = String(value ?? "").replace(/\r\n?/g, "\n");
  const output: string[] = [];
  let visibleColumn = 0;

  for (const character of normalized) {
    if (character === "\n") {
      output.push("\\par\n\\noindent ");
      visibleColumn = 0;
      continue;
    }
    if (visibleColumn >= SAFE_TEXT_BREAK_INTERVAL) {
      output.push("\\allowbreak{}");
      visibleColumn = 0;
    }
    output.push(encodeSafeTextCharacter(character));
    visibleColumn += 1;
  }

  return output.join("");
}

/**
 * Encode text for reader-facing prose: every character goes through the given
 * literal encoder, newlines become paragraph breaks, and explicit break points
 * are inserted only inside whitespace-free tokens longer than
 * LONG_TOKEN_BREAK_THRESHOLD (identifiers, paths) so ordinary words keep their
 * normal hyphenation.
 */
interface TokenBreakPolicy {
  /** Tokens longer than this many characters receive break points. */
  threshold: number;
  /** Minimum characters since the previous break before a separator may break. */
  separatorMinRun: number;
  /** Whether a lower-to-upper case boundary counts as a separator. */
  caseBoundaryBreaks: boolean;
  /** A narrower literal column can require breaks inside long word segments. */
  forcedRun?: number;
}

const PROSE_TOKEN_BREAK_POLICY: TokenBreakPolicy = {
  threshold: LONG_TOKEN_BREAK_THRESHOLD,
  separatorMinRun: LONG_TOKEN_SEPARATOR_MIN_RUN,
  caseBoundaryBreaks: true,
};

// Narrow cells cannot hyphenate \texttt values. Separators and camelCase word
// boundaries are permitted breaks; a late forced break alone can still leave
// an overwide prefix. Every visible character remains in its original order.
const CELL_TOKEN_BREAK_POLICY: TokenBreakPolicy = { threshold: 0, separatorMinRun: 1, caseBoundaryBreaks: true };
// Eight monospaced characters fit the parameter Symbol column at its normal
// font size. Keep this local: wider cells and reader prose retain word breaks.
const PARAMETER_SYMBOL_BREAK_POLICY: TokenBreakPolicy = { ...CELL_TOKEN_BREAK_POLICY, forcedRun: 8 };

function encodeTextWithLongTokenBreaks(
  text: string,
  encode: (character: string) => string,
  policy: TokenBreakPolicy = PROSE_TOKEN_BREAK_POLICY,
): string {
  const normalized = text.replace(/\r\n?/g, "\n");
  const output: string[] = [];
  // Only ASCII whitespace separates tokens. Every other whitespace code point
  // (no-break space, ideographic space, line/paragraph separators, ...) stays a
  // literal character and reaches the encoder unchanged, so the presentation
  // never rewrites a model-authored character into an ordinary space.
  for (const part of normalized.split(/([ \t\n]+)/)) {
    if (!part) continue;
    if (/^[ \t\n]+$/.test(part)) {
      for (const character of part) {
        if (character === "\n") output.push("\\par\n\\noindent ");
        else if (character === "\t") output.push("\\hspace*{2em}");
        else output.push(" ");
      }
      continue;
    }
    const characters = Array.from(part);
    if (characters.length <= policy.threshold) {
      output.push(characters.map(encode).join(""));
      continue;
    }
    let run = 0;
    characters.forEach((character, index) => {
      output.push(encode(character));
      run += 1;
      if (index === characters.length - 1) return;
      // A lower-to-upper case boundary inside a long token (camelCase words in
      // an identifier) is a break opportunity like a separator; this only moves
      // where a line may break and never changes a character.
      const caseBoundary = policy.caseBoundaryBreaks &&
        /^[a-z]$/.test(character) && /^[A-Z]$/.test(characters[index + 1] ?? "");
      if (
        ((LONG_TOKEN_SEPARATORS.has(character) || caseBoundary) && run >= policy.separatorMinRun) ||
        run >= (policy.forcedRun ?? LONG_TOKEN_FORCED_BREAK_RUN)
      ) {
        output.push("\\allowbreak{}");
        run = 0;
      }
    });
  }
  return output.join("");
}

function safeScalarText(value: unknown): string {
  if (typeof value === "string") return value;
  if (value === null) return "null";
  if (value === undefined) return "[undefined]";
  if (typeof value === "number") {
    if (Number.isNaN(value)) return "[NaN]";
    if (value === Number.POSITIVE_INFINITY) return "[positive infinity]";
    if (value === Number.NEGATIVE_INFINITY) return "[negative infinity]";
  }
  if (typeof value === "bigint") return `${value.toString()} [bigint]`;
  if (typeof value === "symbol") return `[symbol: ${value.description ?? "unnamed"}]`;
  if (typeof value === "function") return "[function value is outside the JSON contract]";
  return String(value);
}

function isScalar(value: unknown): boolean {
  return value === null || typeof value !== "object";
}

function collapseWhitespace(value: unknown): string {
  return safeScalarText(value).replace(/[\r\n\t]+/g, " ");
}

function renderLiteralBlock(value: unknown): string {
  const text = safeScalarText(value);
  const rendered = text.length
    ? escapeSourceAuthorityLatexText(text)
    : "\\textit{[empty string]}";
  return [
    "\\begingroup",
    "\\small\\ttfamily\\raggedright",
    `\\noindent ${rendered}\\par`,
    "\\endgroup",
  ].join("\n");
}

// ---------------------------------------------------------------------------
// Reader-facing prose helpers for the Source Digest (prose-style escapes).
// ---------------------------------------------------------------------------

function readerText(value: unknown): string {
  const text = safeScalarText(value);
  return text.length
    ? encodeTextWithLongTokenBreaks(text, encodeSafeTextCharacter)
    : "\\textit{[empty string]}";
}

function readerProseText(value: unknown): string {
  const text = safeScalarText(value);
  return text.length
    ? encodeTextWithLongTokenBreaks(text, (character) =>
      character === "–" ? "--" : character === "—" ? "---" : encodeSafeTextCharacter(character))
    : "\\textit{[empty string]}";
}

function readerLine(value: unknown): string {
  return readerText(collapseWhitespace(value));
}

function readerCode(value: unknown): string {
  return `\\texttt{${readerLine(value)}}`;
}

/** Literal rendering of any value in reader prose: scalars as text, structures as JSON. */
function readerValue(value: unknown, previews: SourceFormulaPreviewMode = "whitelist"): string {
  return typeof value === "string"
    ? renderExplicitReaderMath(value, readerProseText, previews)
    : isScalar(value) ? readerText(value) : readerCode(deterministicDisplayJson(value));
}

function readerCellText(value: unknown): string {
  const text = collapseWhitespace(value);
  return text.length
    ? encodeTextWithLongTokenBreaks(text, encodeSafeTextCharacter, CELL_TOKEN_BREAK_POLICY)
    : "\\textit{[empty string]}";
}

function readerCell(value: unknown): string {
  return isScalar(value)
    ? readerCellText(value)
    : `\\texttt{${readerCellText(deterministicDisplayJson(value))}}`;
}

/** Table cell for an enumeration-like value: scalars in \texttt, structures as JSON. */
function readerCodeCell(value: unknown): string {
  return `\\texttt{${readerCellText(isScalar(value) ? value : deterministicDisplayJson(value))}}`;
}

// The shared workflow PDF compiler has presentation repairs for API-authored
// prose. Ledger metadata and source-exact TeX must not be candidates for those
// repairs, so special characters use stable numeric glyph carriers rather than
// escaped-prose spellings such as `\_` or `\textasciicircum{}`.
function encodeStableLiteralCharacter(character: string): string {
  switch (character) {
    case "\\": return "\\char92{}";
    case "{": return "\\char123{}";
    case "}": return "\\char125{}";
    case "$": return "\\char36{}";
    case "&": return "\\char38{}";
    case "#": return "\\char35{}";
    case "%": return "\\char37{}";
    case "_": return "\\char95{}";
    case "~": return "\\char126{}";
    case "^": return "\\char94{}";
    case "\t": return "\\hspace*{2em}";
    default: {
      const codePoint = character.codePointAt(0) ?? 0;
      if (codePoint >= 0x20 && codePoint <= 0x7e) return character;
      return portableLatinCharacter(character) ?? unicodeCodePointLabel(character);
    }
  }
}

function escapeStableLedgerText(value: unknown): string {
  const text = safeScalarText(value);
  const output: string[] = [];
  let visibleColumn = 0;
  for (const character of text) {
    if (character === "\n") {
      output.push("\\par\n\\noindent ");
      visibleColumn = 0;
      continue;
    }
    if (visibleColumn >= SAFE_TEXT_BREAK_INTERVAL) {
      output.push("\\allowbreak{}");
      visibleColumn = 0;
    }
    output.push(encodeStableLiteralCharacter(character));
    visibleColumn += 1;
  }
  return output.join("") || "\\textit{[empty string]}";
}

function renderStableLedgerLiteralBlock(value: unknown): string {
  return [
    "\\begingroup",
    "\\small\\ttfamily\\raggedright",
    `\\noindent ${escapeStableLedgerText(value)}\\par`,
    "\\endgroup",
  ].join("\n");
}

function asRecord(value: unknown): Record<string, unknown> | undefined {
  return value && typeof value === "object" && !Array.isArray(value)
    ? value as Record<string, unknown>
    : undefined;
}

function asArray(value: unknown): unknown[] {
  return Array.isArray(value) ? value : [];
}

// Ledger prose: stable glyph carriers with reader-style break points.
function stableInline(value: unknown): string {
  const text = safeScalarText(value);
  return text.length
    ? encodeTextWithLongTokenBreaks(text, encodeStableLiteralCharacter)
    : "\\textit{[empty string]}";
}

function stableProseText(value: unknown): string {
  const text = safeScalarText(value);
  return text.length
    ? encodeTextWithLongTokenBreaks(text, (character) =>
      character === "–" ? "--" : character === "—" ? "---" : encodeStableLiteralCharacter(character))
    : "\\textit{[empty string]}";
}

function stableCode(value: unknown): string {
  return `\\texttt{${stableInline(collapseWhitespace(value))}}`;
}

function stableHeading(value: unknown): string {
  return stableInline(collapseWhitespace(value));
}

/** Literal rendering of any value in Ledger prose: scalars as text, structures as JSON. */
function stableValue(value: unknown): string {
  return isScalar(value) ? stableProseText(value) : stableCode(deterministicDisplayJson(value));
}

// Table-cell variants: every separator inside a token is a permitted break so
// \texttt enumeration values cannot overflow a narrow column.
function stableCellText(value: unknown, policy: TokenBreakPolicy = CELL_TOKEN_BREAK_POLICY): string {
  const text = safeScalarText(value);
  return text.length
    ? encodeTextWithLongTokenBreaks(text, encodeStableLiteralCharacter, policy)
    : "\\textit{[empty string]}";
}

function stableCellCode(value: unknown): string {
  return `\\texttt{${stableCellText(collapseWhitespace(value))}}`;
}

function stableParameterSymbol(value: unknown): string {
  return `\\texttt{${stableCellText(collapseWhitespace(value), PARAMETER_SYMBOL_BREAK_POLICY)}}`;
}

function stableCellValue(value: unknown): string {
  return isScalar(value) ? stableCellText(value) : stableCellCode(deterministicDisplayJson(value));
}

// LaTeX reads `\item [text]` (spaces permitted before the bracket) as the
// optional label argument of \item, so a list entry that begins with a
// bracketed tag would replace its bullet instead of rendering literally.
// Square brackets are not escaped by the literal-text encoders because they
// are inert everywhere else, so the guard lives at the single point where they
// become active: an empty group after \item terminates the optional-argument
// scan and the bracket is typeset as ordinary text.
const LIST_ITEM_OPTIONAL_ARGUMENT_PREFIX_PATTERN = /^ *\[/;

function renderListItem(text: string): string {
  return LIST_ITEM_OPTIONAL_ARGUMENT_PREFIX_PATTERN.test(text)
    ? `\\item{}${text}`
    : `\\item ${text}`;
}

const LIST_ITEM_SEPARATION = "\\setlength{\\itemsep}{0.18em}";
const COMPACT_LIST_ITEM_SEPARATION = "\\setlength{\\itemsep}{0.08em}";

function renderCompactStringList(label: string, value: unknown): string[] {
  const entries = asArray(value);
  const lines = [`\\subsection*{${label}}`];
  if (!Array.isArray(value) && value !== undefined) return [...lines, `${stableValue(value)}\\par`];
  if (!entries.length) return [...lines, "\\textit{None recorded.}\\par"];
  lines.push("\\begin{itemize}", LIST_ITEM_SEPARATION);
  for (const entry of entries) lines.push(renderListItem(stableValue(entry)));
  lines.push("\\end{itemize}");
  return lines;
}

function renderInlineArray(value: unknown, code: (entry: unknown) => string = stableCode): string {
  if (!Array.isArray(value)) return value === undefined ? "\\textit{none}" : stableValue(value);
  return value.length
    ? value.map((entry) => code(entry)).join("; ")
    : "\\textit{none}";
}

function renderCompactCodeList(
  label: string,
  value: unknown,
  code: (entry: unknown) => string = stableCode,
): string[] {
  const entries = asArray(value);
  const lines = [`\\textbf{${label}:}\\par`];
  if (!Array.isArray(value) && value !== undefined) return [...lines, `${stableValue(value)}\\par`];
  if (!entries.length) return [...lines, "\\textit{None.}\\par"];
  lines.push("\\begin{itemize}", COMPACT_LIST_ITEM_SEPARATION, "\\small");
  for (const entry of entries) lines.push(renderListItem(code(entry)));
  lines.push("\\end{itemize}");
  return lines;
}

function renderHeading(label: string, depth: number): string {
  // Section arguments cannot contain paragraph tokens. JSON keys may legally
  // contain newlines, so collapse heading whitespace before applying the same
  // literal-text escaping used for values.
  const headingLabel = String(label || "[unnamed field]").replace(/[\r\n\t]+/g, " ");
  const safeLabel = escapeSourceAuthorityLatexText(headingLabel);
  if (depth <= 0) return `\\section*{${safeLabel}}`;
  if (depth === 1) return `\\subsection*{${safeLabel}}`;
  // Run-in \paragraph headings can strand Item/field labels at a page foot
  // when the next field is another heading. A block heading with a terminal
  // no-break penalty keeps the complete heading chain with its first value.
  return `\\par\\addvspace{0.6em}\\noindent\\textbf{${safeLabel}}\\par\\nopagebreak[4]`;
}

function sortedObjectKeys(
  value: Record<string, unknown>,
  preferredOrder: readonly string[] = [],
): string[] {
  const keys = Object.keys(value);
  const preference = new Map(preferredOrder.map((key, index) => [key, index]));
  return keys.sort((left, right) => {
    const leftIndex = preference.get(left);
    const rightIndex = preference.get(right);
    if (leftIndex !== undefined || rightIndex !== undefined) {
      if (leftIndex === undefined) return 1;
      if (rightIndex === undefined) return -1;
      return leftIndex - rightIndex;
    }
    return left < right ? -1 : left > right ? 1 : 0;
  });
}

function renderValue(
  value: unknown,
  label: string,
  depth: number,
  state: RenderState,
): string[] {
  const lines = [renderHeading(label, depth)];
  if (value === null || typeof value !== "object") {
    lines.push(renderLiteralBlock(value));
    return lines;
  }

  if (depth >= MAX_RENDER_DEPTH) {
    lines.push(renderLiteralBlock(
      `[presentation depth limit ${MAX_RENDER_DEPTH} reached; canonical JSON retains the complete value]`,
    ));
    return lines;
  }

  if (state.activeObjects.has(value)) {
    lines.push(renderLiteralBlock("[cyclic object reference; not valid canonical JSON]"));
    return lines;
  }

  state.activeObjects.add(value);
  try {
    if (Array.isArray(value)) {
      if (!value.length) {
        lines.push("\\textit{[empty array]}\\par");
      } else {
        value.forEach((entry, index) => {
          lines.push(...renderValue(entry, `Item ${index + 1}`, depth + 1, state));
        });
      }
      return lines;
    }

    const record = value as Record<string, unknown>;
    let keys: string[];
    try {
      keys = sortedObjectKeys(record);
    } catch (error) {
      lines.push(renderLiteralBlock(
        `[object properties could not be enumerated: ${error instanceof Error ? error.message : String(error)}]`,
      ));
      return lines;
    }
    if (!keys.length) {
      lines.push("\\textit{[empty object]}\\par");
      return lines;
    }
    for (const key of keys) {
      try {
        lines.push(...renderValue(record[key], key, depth + 1, state));
      } catch (error) {
        lines.push(
          renderHeading(key, depth + 1),
          renderLiteralBlock(
            `[field could not be rendered: ${error instanceof Error ? error.message : String(error)}]`,
          ),
        );
      }
    }
    return lines;
  } finally {
    state.activeObjects.delete(value);
  }
}

/** Render one field through the generic literal field tree, never throwing. */
function renderGenericField(
  value: unknown,
  label: string,
  depth: number,
  state: RenderState,
): string[] {
  try {
    return renderValue(value, label, depth, state);
  } catch (error) {
    return [
      renderHeading(label, depth),
      renderLiteralBlock(
        `[field could not be rendered: ${error instanceof Error ? error.message : String(error)}]`,
      ),
    ];
  }
}

function rootFieldOrder(kind: SourceAuthorityArtifactKind): readonly string[] {
  return kind === "source_digest"
    ? SOURCE_DIGEST_ROOT_ORDER
    : SOURCE_FORMULA_LEDGER_ROOT_ORDER;
}

interface SafeSourceFormulaPreview {
  body: string;
  environment: string;
}

function isAlignmentEnvironment(environment: string | undefined): boolean {
  return Boolean(environment && /^(?:aligned|alignedat|split|cases|array|.*matrix|gathered)$/.test(environment));
}

// A blank line inside a math environment is a paragraph break, which LaTeX
// rejects ("Missing $ inserted"). Removing a `\label{}` from a preview can
// leave such a whitespace-only line behind, so the preview body drops
// trailing whitespace and whitespace-only lines. Whitespace that follows a
// backslash is kept because `\ ` is a control-space token.
function foldPreviewBlankLines(body: string): string {
  return body
    .split("\n")
    .map((line) => line.replace(/(^|[^\\])[ \t]+$/, "$1"))
    .filter((line) => line.trim().length > 0)
    .join("\n");
}

const REQUIRED_PREVIEW_ARGUMENT_COUNTS = new Map<string, number>([
  ...["frac", "dfrac", "tfrac", "binom", "dbinom", "tbinom"].map(command => [command, 2] as const),
  ...["sqrt", "mathrm", "mathbf", "mathit", "mathsf", "mathtt", "mathcal", "mathbb", "mathfrak",
    "operatorname", "text", "textrm", "textnormal", "mbox", "overline", "underline", "widehat", "widetilde",
    "hat", "bar", "vec", "dot", "ddot", "tilde", "tag", "label"].map(command => [command, 1] as const),
]);
const PREVIEW_DELIMITER_COMMANDS = new Set([
  "left", "right", "middle", "big", "Big", "bigg", "Bigg", "bigl", "bigr", "Bigl", "Bigr", "biggl", "biggr", "Biggl", "Biggr",
]);
const PREVIEW_DELIMITER_TOKENS = new Set([
  "(", ")", "[", "]", "|", "/", ".", "\\{", "\\}", "\\|", "\\langle", "\\rangle", "\\lvert", "\\rvert", "\\lVert", "\\rVert", "\\vert", "\\Vert",
  "\\uparrow", "\\downarrow", "\\updownarrow", "\\Uparrow", "\\Downarrow", "\\Updownarrow",
]);
const NON_ARGUMENT_PREVIEW_COMMANDS = new Set([
  "begin", "end", "notag", "nonumber", "over", "rm", "cal", "scriptstyle", "scriptscriptstyle", "textstyle", "displaystyle", "indent",
  "quad", "qquad", "enspace", "thinspace", "negthinspace", "hspace", ...PREVIEW_DELIMITER_COMMANDS,
]);

/** A closed command name is not a complete math expression. In particular, a
 * bare accent can consume APSourceFitMath's closing group/math delimiter. Only
 * test local token/argument completeness; never insert an operand or rewrite
 * accepted science. Unsupported syntax keeps the existing literal fallback.
 * This is bounded lexical validation, not a general TeX parser or proof that
 * arbitrary combinations of whitelisted commands are scientifically correct. */
function hasCompletePreviewMathArguments(input: string): boolean {
  const tokens = input.match(/\\(?:[A-Za-z@]+|[\s\S])|[^\s]/g) ?? [];
  const groupEnds = new Map<number, number>(), groups: number[] = [];
  for (const [index, token] of tokens.entries()) {
    if (token === "{") groups.push(index);
    else if (token === "}") {
      const start = groups.pop();
      if (start === undefined) return false;
      groupEnds.set(start, index);
    }
  }
  if (groups.length) return false;
  let work = Math.max(32, tokens.length * 8);
  const argumentEnd = (index: number): number | undefined => {
    if (--work < 0) return undefined;
    const token = tokens[index];
    if (token === undefined || ["}", "&", "^", "_", "'", "\\\\", "\\ ", "\\,", "\\;", "\\:", "\\!", "\\/", "\\-"].includes(token)) return undefined;
    if (token === "{") { const end = groupEnds.get(index); return end === undefined ? undefined : end + 1; }
    if (token.startsWith("\\")) {
      const command = token.slice(1);
      // Macro parameters capture one token, not an inferred nested expression.
      // Require an explicit group for an argument that itself needs operands;
      // e.g. preserve \frac{\hat{x}}{y}, but never guess the scope of \frac\hat{x}{y}.
      if (REQUIRED_PREVIEW_ARGUMENT_COUNTS.has(command) || NON_ARGUMENT_PREVIEW_COMMANDS.has(command) || command === ".") return undefined;
    }
    return index + 1;
  };
  for (const [index, token] of tokens.entries()) {
    if (--work < 0) return false;
    const command = token.startsWith("\\") ? token.slice(1) : "";
    let count = token === "^" || token === "_" || token === "\\." ? 1 : REQUIRED_PREVIEW_ARGUMENT_COUNTS.get(command) ?? 0;
    if (PREVIEW_DELIMITER_COMMANDS.has(command)) {
      if (!PREVIEW_DELIMITER_TOKENS.has(tokens[index + 1] ?? "")) return false;
      continue;
    }
    if (!count) continue;
    let cursor = index + 1;
    if ((command === "operatorname" || command === "tag") && tokens[cursor] === "*") cursor++;
    if (command === "sqrt" && tokens[cursor] === "[") {
      cursor++;
      // TeX's optional argument ends at the next ungrouped ]; braced subgroups
      // are skipped atomically. A shared work limit bounds pathological input.
      while (cursor < tokens.length && tokens[cursor] !== "]") {
        if (--work < 0 || tokens[cursor] === "}") return false;
        cursor = tokens[cursor] === "{" ? (groupEnds.get(cursor) ?? tokens.length) + 1 : cursor + 1;
      }
      if (tokens[cursor] !== "]") return false;
      cursor++;
    }
    while (count-- > 0) {
      const end = argumentEnd(cursor);
      if (end === undefined) return false;
      cursor = end;
    }
  }
  return true;
}

function buildSafeSourceFormulaPreview(
  sourceExactTex: unknown,
  environmentKind: unknown,
  manuscriptSymbols = false,
  horizontalSpacing = false,
): SafeSourceFormulaPreview | undefined {
  if (typeof sourceExactTex !== "string" || !sourceExactTex.trim()) return undefined;
  if (sourceExactTex.length > MAX_SAFE_FORMULA_PREVIEW_CHARS) return undefined;
  const outerEnvironment = SAFE_SOURCE_FORMULA_OUTER_ENVIRONMENTS[String(environmentKind ?? "").trim()];
  if (!outerEnvironment) return undefined;

  const input = sourceExactTex.replace(/\r\n?/g, "\n");
  if (
    input.includes("^^") ||
    Array.from(input).some((character) => {
      const codePoint = character.codePointAt(0) ?? 0;
      return character !== "\n" && character !== "\t" && (codePoint < 0x20 || codePoint > 0x7e);
    })
  ) {
    return undefined;
  }
  if (!hasCompletePreviewMathArguments(input)) return undefined;
  const output: string[] = [];
  const environmentStack: string[] = [];
  let braceDepth = 0;
  let delimiterDepth = 0;

  for (let index = 0; index < input.length; index += 1) {
    const character = input[index]!;
    if (character === "%" || character === "#" || character === "$") return undefined;
    if (character === "{") {
      braceDepth += 1;
      output.push(character);
      continue;
    }
    if (character === "}") {
      braceDepth -= 1;
      if (braceDepth < 0) return undefined;
      output.push(character);
      continue;
    }
    if (character === "&") {
      const outerAllowsAlignment = /^(?:align|flalign|eqnarray)/.test(outerEnvironment);
      if (!outerAllowsAlignment && !environmentStack.some(isAlignmentEnvironment)) return undefined;
      output.push(character);
      continue;
    }
    if (character !== "\\") {
      output.push(character);
      continue;
    }

    const next = input[index + 1];
    if (!next) return undefined;
    if (/[A-Za-z@]/.test(next)) {
      let commandEnd = index + 2;
      while (commandEnd < input.length && /[A-Za-z@]/.test(input[commandEnd]!)) commandEnd += 1;
      const command = input.slice(index + 1, commandEnd);
      // Future-only inert layout syntax: a complete fixed numeric dimension,
      // never a length register, expression, glue, definition or nested TeX.
      // Keep the exact authored spacing, including its sign and optional star;
      // the existing whole-expression grammar still owns all other tokens.
      if (manuscriptSymbols && horizontalSpacing && command === "hspace") {
        let dimensionStart = commandEnd;
        if (input[dimensionStart] === "*") dimensionStart += 1;
        while (dimensionStart < input.length && /[ \t\n]/.test(input[dimensionStart]!)) dimensionStart += 1;
        if (input[dimensionStart] !== "{") return undefined;
        const dimensionEnd = input.indexOf("}", dimensionStart + 1);
        if (dimensionEnd < 0) return undefined;
        const dimension = /^[ \t]*([+-]?(?:\d+(?:\.\d*)?|\.\d+))[ \t]*(em|ex|pt)[ \t]*$/.exec(input.slice(dimensionStart + 1, dimensionEnd));
        if (!dimension) return undefined;
        const amount = Number(dimension[1]);
        const limit = dimension[2] === "em" ? 8 : dimension[2] === "ex" ? 16 : 80;
        if (!Number.isFinite(amount) || Math.abs(amount) > limit) return undefined;
        output.push(input.slice(index, dimensionEnd + 1));
        index = dimensionEnd;
        continue;
      }
      if (!SAFE_SOURCE_FORMULA_CONTROL_WORDS.has(command)
        && !(manuscriptSymbols && (command === "square" || command === "Box"))) return undefined;
      // A safe command name does not by itself make a valid expression. Reject
      // common unmatched sizing delimiters locally, without asking the model
      // to author again or disabling previews of unrelated valid equations.
      if (command === "left") delimiterDepth += 1;
      if (command === "right") {
        delimiterDepth -= 1;
        if (delimiterDepth < 0) return undefined;
      }
      if (command === "middle" && delimiterDepth === 0) return undefined;

      let argumentStart = commandEnd;
      while (argumentStart < input.length && /[ \t]/.test(input[argumentStart]!)) argumentStart += 1;
      if (command === "label") {
        if (input[argumentStart] !== "{") return undefined;
        const labelEnd = input.indexOf("}", argumentStart + 1);
        if (labelEnd < 0) return undefined;
        const label = input.slice(argumentStart + 1, labelEnd);
        if (!/^[A-Za-z0-9:._/-]*$/.test(label)) return undefined;
        index = labelEnd;
        continue;
      }

      if (command === "begin" || command === "end") {
        if (input[argumentStart] !== "{") return undefined;
        const nameEnd = input.indexOf("}", argumentStart + 1);
        if (nameEnd < 0) return undefined;
        const name = input.slice(argumentStart + 1, nameEnd);
        if (!SAFE_SOURCE_FORMULA_SUBENVIRONMENTS.has(name)) return undefined;
        if (command === "begin") {
          environmentStack.push(name);
        } else if (environmentStack.pop() !== name) {
          return undefined;
        }
        output.push(input.slice(index, nameEnd + 1));
        index = nameEnd;
        continue;
      }

      output.push(input.slice(index, commandEnd));
      index = commandEnd - 1;
      continue;
    }

    if (!SAFE_SOURCE_FORMULA_CONTROL_SYMBOLS.has(next)) return undefined;
    if (
      next === "\\" &&
      !/^(?:align|flalign|gather|multline|eqnarray)/.test(outerEnvironment) &&
      !environmentStack.some(isAlignmentEnvironment)
    ) {
      return undefined;
    }
    output.push(`\\${next}`);
    index += 1;
  }

  if (braceDepth !== 0 || delimiterDepth !== 0 || environmentStack.length) return undefined;
  const body = foldPreviewBlankLines(output.join("")).trim();
  return body ? { body, environment: outerEnvironment } : undefined;
}

const SAFE_FORMULA_PREVIEW_BEGIN_MARKER = "% AUTOPHYSICIST_SAFE_SOURCE_FORMULA_PREVIEW_BEGIN";
const SAFE_FORMULA_PREVIEW_END_MARKER = "% AUTOPHYSICIST_SAFE_SOURCE_FORMULA_PREVIEW_END";

function renderPreviewBlock(preview: SafeSourceFormulaPreview): string[] {
  // An equation body (including its original aligned/matrix subenvironment)
  // can be measured without rewriting rows or mathematical tokens. Tagged
  // and top-level alignment environments retain their original TeX structure.
  const fitBody = preview.environment === "equation*" && !/\\tag\b/.test(preview.body);
  return [
    "\\textit{Whitelisted display preview (non-authoritative):}\\par",
    SAFE_FORMULA_PREVIEW_BEGIN_MARKER,
    `\\begin{${preview.environment}}`,
    ...(fitBody ? ["\\APSourceFitMath{\\displaystyle}{"] : []),
    preview.body,
    ...(fitBody ? ["}"] : []),
    `\\end{${preview.environment}}`,
    SAFE_FORMULA_PREVIEW_END_MARKER,
  ];
}

/** Only complete, explicit math delimiters in reader prose are interpreted. */
function renderExplicitReaderMath(
  text: string,
  literal: (value: unknown) => string,
  previews: SourceFormulaPreviewMode,
  proseLiteral: (value: unknown) => string = literal,
): string {
  if (previews === "off") return literal(text);
  const escapedAt = (index: number): boolean => {
    let slashes = 0;
    for (let cursor = index - 1; cursor >= 0 && text[cursor] === "\\"; cursor -= 1) slashes += 1;
    return slashes % 2 === 1;
  };
  const pieces: string[] = [];
  let literalStart = 0;
  for (let index = 0; index < text.length; index += 1) {
    if (escapedAt(index)) continue;
    const opening = text.startsWith("\\(", index) ? "\\("
      : text.startsWith("\\[", index) ? "\\["
        : text.startsWith("$$", index) ? "$$"
          : text[index] === "$" ? "$" : undefined;
    if (!opening) continue;
    const closing = opening === "\\(" ? "\\)" : opening === "\\[" ? "\\]" : opening;
    let end = text.indexOf(closing, index + opening.length);
    while (end >= 0 && escapedAt(end)) end = text.indexOf(closing, end + closing.length);
    if (end < 0) continue;
    const raw = text.slice(index, end + closing.length);
    const body = text.slice(index + opening.length, end);
    const preview = buildSafeInlineMathPreview(body);
    if (index > literalStart) pieces.push(proseLiteral(text.slice(literalStart, index)));
    if (!preview) pieces.push(literal(raw));
    else if (opening === "$$" || opening === "\\[") {
      pieces.push(`\\par\\noindent\\APSourceFitMath{\\displaystyle}{${preview}}\\par\n`);
    } else {
      const following = text[end + closing.length] ?? "";
      const closingPunctuation = /^[,.;:!?)\]}'"，。；：！？）】》”’]$/.test(following);
      pieces.push(renderInlineMathPreview(preview, !closingPunctuation));
    }
    index = end + closing.length - 1;
    literalStart = index + 1;
  }
  if (!pieces.length) return proseLiteral(text);
  if (literalStart < text.length) pieces.push(proseLiteral(text.slice(literalStart)));
  return pieces.join("");
}

function buildSafeInlineMathPreview(body: string): string | undefined {
  const preview = buildSafeSourceFormulaPreview(body, "equation");
  // These commands need a display/alignment context and cannot run inside an
  // inline text box. Unsupported input remains literal, including delimiters.
  if (!preview || /\\(?:begin|end|tag|notag|nonumber)\b|\\\\/.test(preview.body)) return undefined;
  return preview.body;
}

function renderInlineMathPreview(body: string, breakAfter = true): string {
  // A bare penalty cannot break before a fitting but wide, indivisible formula
  // when the preceding short line has too little stretch. Balanced fill glue
  // permits that line to end naturally, with zero net width if no break is
  // taken. The positive penalty prefers ordinary prose breaks when possible.
  // Keep the accepted formula together; never split or rewrite its tokens.
  const math = `\\APSourceFitMath{\\textstyle}{${body}}`;
  // Source tables often write GeV$^{2}$: do not detach the exponent from
  // its preceding literal unit by inserting a line-break opportunity.
  return /^[\^_]/.test(body) ? math : `\\hfil\\penalty500\\hfilneg${math}${breakAfter ? "\\allowbreak{}" : ""}`;
}

/** Never infer mathematics from a natural-language field value. */
function renderLedgerMathField(
  value: unknown,
  literal: (entry: unknown) => string,
  previews: SourceFormulaPreviewMode,
): string {
  if (typeof value !== "string" || previews === "off") return literal(value);
  const body = value.trim();
  if (/(?:\$|\\\(|\\\[)/.test(body)) {
    return renderExplicitReaderMath(value, literal, previews);
  }
  // In unmarked prose/math fields, s^-2 or x^12 may intend a multi-token
  // exponent, but TeX would superscript only '-' or '1'. Never invent braces
  // or silently project a different expression. Explicitly braced TeX and
  // source-exact display bodies retain their authored mathematical structure.
  if (/\^\s*(?:[+-]|\d(?:\s*\d|\.\d))/.test(body)) return literal(value);
  // Bare values/symbols already read correctly. Only explicit mathematical
  // structure is promoted; prose such as "not reported" or "source_fit_only"
  // must not silently become a product of italic letters.
  if (!/[\\_^=+*/<>]/.test(body)) return literal(value);
  const words = body
    .replace(/\\(?:text|textrm|textnormal|mathrm|mathbf|mathit|mathsf|mathtt)\{[^{}]*\}/g, "x")
    .replace(/\\[A-Za-z]+/g, "")
    .match(/[A-Za-z]{3,}/g) ?? [];
  if (words.some((word) => !/^(?:GeV|MeV|keV|TeV|eV|fm|cm|mm|Hz|kHz|MHz|GHz|mol)$/.test(word))) {
    return literal(value);
  }
  const preview = buildSafeInlineMathPreview(body);
  return preview ? renderInlineMathPreview(preview) : literal(value);
}

function previewOmittedNotice(mode: SourceFormulaPreviewMode, scope: "display" | "inline"): string {
  if (mode === "off") {
    return "\\textit{Display preview omitted: formula previews are disabled in this presentation copy; the source-exact transcription in the appendix is the literal record.}\\par";
  }
  return scope === "display"
    ? "\\textit{Display preview omitted: the source expression uses an unsupported environment or syntax outside the strict local allow-list.}\\par"
    : "\\textit{Display preview omitted by the strict local allow-list.}\\par";
}

function deterministicDisplayJson(value: unknown): string {
  const active = new WeakSet<object>();
  const normalize = (entry: unknown, depth: number): unknown => {
    if (entry === null || typeof entry !== "object") return entry;
    if (depth >= MAX_RENDER_DEPTH) return `[depth limit ${MAX_RENDER_DEPTH}; canonical JSON retains the value]`;
    if (active.has(entry)) return "[cyclic reference; outside canonical JSON contract]";
    active.add(entry);
    try {
      if (Array.isArray(entry)) return entry.map((item) => normalize(item, depth + 1));
      const record = entry as Record<string, unknown>;
      return Object.fromEntries(
        Object.keys(record).sort().map((key) => [key, normalize(record[key], depth + 1)]),
      );
    } finally {
      active.delete(entry);
    }
  };
  try {
    return JSON.stringify(normalize(value, 0));
  } catch (error) {
    return `[value could not be serialized: ${error instanceof Error ? error.message : String(error)}]`;
  }
}

/** Complete canonical-JSON audit listing, with an iterative walk rather than a
 * presentation-depth cutoff. Strings are still escaped as inert TeX afterward. */
function completeAuditDisplayJson(value: unknown): string {
  type Part = { value: unknown } | { text: string } | { leave: object };
  const pending: Part[] = [{ value }], output: string[] = [], active = new WeakSet<object>();
  while (pending.length) {
    const part = pending.pop()!;
    if ("text" in part) { output.push(part.text); continue; }
    if ("leave" in part) { active.delete(part.leave); continue; }
    const item = part.value;
    if (!item || typeof item !== "object") {
      output.push(JSON.stringify(item) ?? JSON.stringify(safeScalarText(item))); continue;
    }
    if (active.has(item)) throw new TypeError("Complete Source audit requires acyclic canonical JSON.");
    active.add(item); pending.push({ leave: item });
    if (Array.isArray(item)) {
      output.push("["); pending.push({ text: "]" });
      for (let i = item.length - 1; i >= 0; i--) {
        pending.push({ value: item[i] }); if (i) pending.push({ text: "," });
      }
    } else {
      output.push("{"); pending.push({ text: "}" });
      const record = item as Record<string, unknown>, keys = Object.keys(record).sort();
      for (let i = keys.length - 1; i >= 0; i--) {
        pending.push({ value: record[keys[i]!] }, { text: `${JSON.stringify(keys[i])}:` });
        if (i) pending.push({ text: "," });
      }
    }
  }
  return output.join("");
}

// ---------------------------------------------------------------------------
// Shared document scaffolding.
// ---------------------------------------------------------------------------

// Only packages from the TeX Live base/required collections are loaded so the
// canonical TeX stays compilable on small installations.
export function sourceAuthorityDocumentPreamble(): string[] {
  return [
    "\\documentclass[10pt]{article}",
    "\\usepackage[a4paper,margin=2.2cm]{geometry}",
    "\\usepackage{amsmath,amssymb}",
    "\\usepackage{graphicx}",
    "\\usepackage{needspace}",
    "\\usepackage{array}",
    "\\usepackage{longtable}",
    "\\usepackage{booktabs}",
    "\\setlength{\\parindent}{0pt}",
    "\\setlength{\\parskip}{0.4em}",
    "\\setlength{\\emergencystretch}{6em}",
    "\\allowdisplaybreaks",
    "\\sloppy",
    // Only shrink a math box that exceeds its current paragraph/table-cell
    // width. The source body is unchanged, and ordinary equations keep their
    // normal font size. This adds no process or per-equation compile pass.
    "\\newsavebox{\\APSourceMathBox}",
    "\\newcommand{\\APSourceFitMath}[2]{\\begingroup\\sbox{\\APSourceMathBox}{$#1 #2$}\\ifdim\\wd\\APSourceMathBox>\\linewidth\\ifmmode\\else\\hfil\\penalty0\\hfilneg\\fi\\resizebox{\\linewidth}{!}{\\usebox{\\APSourceMathBox}}\\ifmmode\\else\\hfil\\penalty0\\hfilneg\\fi\\else\\usebox{\\APSourceMathBox}\\fi\\endgroup}",
    // Parameter values are also printed in full-width details. Measure safe
    // inline content without APSourceFitMath's shrinking: a narrow table cell
    // either keeps normal-size mathematics or points to that complete detail.
    "\\newcommand{\\APSourceParameterValue}[2]{\\begingroup\\renewcommand{\\APSourceFitMath}[2]{\\mbox{$##1 ##2$}}\\sbox{\\APSourceMathBox}{#2}\\ifdim\\wd\\APSourceMathBox>\\linewidth\\textit{See detail #1}\\else\\usebox{\\APSourceMathBox}\\fi\\endgroup}",
    "\\begin{document}",
  ];
}

/** Reuse the closed math grammar in other local reader layouts. The literal
 * encoder must escape all TeX syntax; it never influences the math allow-list. */
export function renderSourceAuthorityReaderMath(text: string, literal: (text: string) => string): string {
  return renderExplicitReaderMath(text, value => literal(String(value ?? "")), "whitelist");
}

/** Closed, non-executing mathematical grammar for the PRD presentation only.
 * Keep all historical Source previews unchanged. Square/Box are inert AMS
 * symbols, not authored macros. New lightweight callers may explicitly enable
 * bounded horizontal spacing; the default protected grammar stays unchanged.
 * The caller may change layout, never operands. */
export function safeManuscriptMathPreview(body: string, options: { readonly horizontalSpacing?: boolean } = {}): string | undefined {
  return buildSafeSourceFormulaPreview(body, "equation", true, options.horizontalSpacing === true)?.body;
}

const TABLE_TEXT_COLUMN = "\\raggedright\\arraybackslash";

function textColumn(width: string): string {
  return `>{${TABLE_TEXT_COLUMN}}p{${width}\\linewidth}`;
}

function renderGlanceTable(rows: Array<[string, string]>): string[] {
  return [
    "\\section*{At a glance}",
    "\\begin{center}",
    `\\begin{tabular}{@{}>{\\bfseries}l${textColumn("0.62")}@{}}`,
    "\\toprule",
    "Item & \\textbf{Value}\\tabularnewline",
    "\\midrule",
    ...rows.map(([label, value]) => `${label} & ${value}\\tabularnewline`),
    "\\bottomrule",
    "\\end{tabular}",
    "\\end{center}",
  ];
}

function renderLongtableHead(header: string): string[] {
  return [
    "\\toprule",
    header,
    "\\midrule",
    "\\endfirsthead",
    "\\toprule",
    header,
    "\\midrule",
    "\\endhead",
    "\\bottomrule",
    "\\endlastfoot",
  ];
}

function renderAdditionalAcceptedFields(
  artifact: Record<string, unknown>,
  handled: ReadonlySet<string>,
  state: RenderState,
): string[] {
  let keys: string[];
  try {
    keys = sortedObjectKeys(artifact).filter((key) => !handled.has(key));
  } catch (error) {
    return [
      "\\section*{Additional accepted fields}",
      renderLiteralBlock(
        `[root object could not be enumerated: ${error instanceof Error ? error.message : String(error)}]`,
      ),
    ];
  }
  if (!keys.length) return [];
  const lines = ["\\section*{Additional accepted fields}"];
  for (const key of keys) lines.push(...renderGenericField(artifact[key], key, 1, state));
  return lines;
}

// ---------------------------------------------------------------------------
// Source Digest reader view.
// ---------------------------------------------------------------------------

function digestHasIdentifiers(value: unknown): boolean {
  return typeof value === "string" && value.split(/\s+/).some((token) =>
    token.length > LONG_TOKEN_BREAK_THRESHOLD ||
    (token.length >= 12 && /[_:/]/.test(token) && /[A-Za-z]/.test(token)));
}

function raggedDigestParagraph(text: string): string {
  return `\\begingroup\\raggedright\n${text}\\par\n\\endgroup`;
}

function renderDigestParagraph(value: unknown, previews: SourceFormulaPreviewMode = "whitelist"): string[] {
  const text = readerValue(value, previews);
  return [digestHasIdentifiers(value) ? raggedDigestParagraph(text) : `${text}\\par`];
}

function renderDigestCode(value: unknown): string[] {
  return [raggedDigestParagraph(isScalar(value) ? readerCode(value) : readerValue(value))];
}

function renderDigestList(
  value: unknown,
  environment: "enumerate" | "itemize",
  compact = false,
  previews: SourceFormulaPreviewMode = "whitelist",
): string[] {
  if (!Array.isArray(value)) return renderDigestParagraph(value, previews);
  if (!value.length) return ["\\textit{None recorded.}\\par"];
  const lines = [
    `\\begin{${environment}}`,
    compact ? COMPACT_LIST_ITEM_SEPARATION : LIST_ITEM_SEPARATION,
    ...(value.some(digestHasIdentifiers) ? ["\\raggedright"] : []),
    ...(compact ? ["\\small"] : []),
  ];
  for (const entry of value) lines.push(renderListItem(readerValue(entry, previews)));
  lines.push(`\\end{${environment}}`);
  return lines;
}

function renderDigestCodeList(value: unknown): string {
  if (!Array.isArray(value)) return readerValue(value);
  return value.length ? value.map((entry) => readerCodeCell(entry)).join("; ") : "\\textit{none}";
}

function renderDigestAudit(value: unknown, state: RenderState, previews: SourceFormulaPreviewMode): string[] {
  const audit = asRecord(value);
  if (!audit) return renderDigestParagraph(value, previews);
  const lines: string[] = [];
  const handled = new Set<string>();
  const tableRows: Array<[string, string]> = [];
  if ("applicability" in audit) {
    handled.add("applicability");
    tableRows.push(["Applicability", readerCodeCell(audit.applicability)]);
  }
  if ("downstreamDisposition" in audit) {
    handled.add("downstreamDisposition");
    tableRows.push(["Downstream disposition", readerCell(audit.downstreamDisposition)]);
  }
  if (tableRows.length) {
    lines.push(
      `\\begin{tabular}{@{}>{\\bfseries}l${textColumn("0.68")}@{}}`,
      "\\toprule",
      ...tableRows.map(([label, cell]) => `${label} & ${cell}\\tabularnewline`),
      "\\bottomrule",
      "\\end{tabular}",
      "\\par",
    );
  }
  if ("sourceSignals" in audit) {
    handled.add("sourceSignals");
    lines.push("\\subsection*{Source signals}", ...renderDigestList(audit.sourceSignals, "itemize", false, previews));
  }
  if ("missingAuthorityDimensions" in audit) {
    handled.add("missingAuthorityDimensions");
    lines.push(
      "\\subsection*{Missing authority dimensions}",
      ...renderDigestList(audit.missingAuthorityDimensions, "itemize", false, previews),
    );
  }
  for (const key of sortedObjectKeys(audit).filter((entry) => !handled.has(entry))) {
    lines.push(...renderGenericField(audit[key], key, 1, state));
  }
  return lines;
}

function renderDigestCoverage(value: unknown, state: RenderState, previews: SourceFormulaPreviewMode): string[] {
  const coverage = asRecord(value);
  if (!coverage) return renderDigestParagraph(value, previews);
  const lines: string[] = [];
  const handled = new Set<string>();
  if ("reviewedChunkIds" in coverage) {
    handled.add("reviewedChunkIds");
    lines.push(raggedDigestParagraph(`\\textbf{Reviewed chunk IDs:} ${renderDigestCodeList(coverage.reviewedChunkIds)}`));
  }
  if ("sourceMaterialReviewed" in coverage) {
    handled.add("sourceMaterialReviewed");
    lines.push(
      "\\subsection*{Source material reviewed}",
      ...renderDigestList(coverage.sourceMaterialReviewed, "itemize", false, previews),
    );
  }
  if ("unresolvedMaterial" in coverage) {
    handled.add("unresolvedMaterial");
    lines.push(
      "\\subsection*{Unresolved material}",
      ...renderDigestList(coverage.unresolvedMaterial, "itemize", false, previews),
    );
  }
  for (const key of sortedObjectKeys(coverage).filter((entry) => !handled.has(entry))) {
    lines.push(...renderGenericField(coverage[key], key, 1, state));
  }
  return lines;
}

function renderDigestGlance(artifact: Record<string, unknown>): string[] {
  const rows: Array<[string, string]> = [];
  const audit = asRecord(artifact.calibrationAndInferenceAudit);
  const coverage = asRecord(artifact.coverage);
  const countCell = (value: unknown): string =>
    Array.isArray(value) ? String(value.length) : readerCell(value);
  if ("status" in artifact) rows.push([isRecordedSourceAssessment(artifact) ? "Record status" : "Review status", readerCodeCell(artifact.status)]);
  if ("sourceRepresentation" in artifact) {
    rows.push(["Source representation", readerCodeCell(artifact.sourceRepresentation)]);
  }
  if (audit && "applicability" in audit) rows.push(["Audit applicability", readerCodeCell(audit.applicability)]);
  if (audit && "downstreamDisposition" in audit) {
    rows.push(["Downstream disposition", readerCell(audit.downstreamDisposition)]);
  }
  if (audit && "missingAuthorityDimensions" in audit) {
    const dimensions = audit.missingAuthorityDimensions;
    rows.push([
      "Missing authority dimensions",
      Array.isArray(dimensions)
        ? `${dimensions.length}${dimensions.length ? `: ${renderDigestCodeList(dimensions)}` : ""}`
        : readerCell(dimensions),
    ]);
  }
  if (coverage && "reviewedChunkIds" in coverage) {
    rows.push(["Reviewed chunks", countCell(coverage.reviewedChunkIds)]);
  }
  if (coverage && "unresolvedMaterial" in coverage) {
    rows.push(["Unresolved material entries", countCell(coverage.unresolvedMaterial)]);
  }
  if ("nextStage" in artifact) rows.push(["Next stage", readerCodeCell(artifact.nextStage)]);
  return rows.length ? renderGlanceTable(rows) : [];
}

function renderSourceDigestDocument(artifactJson: unknown, options?: SourceAuthorityRenderOptions): string {
  const previews = options?.formulaPreviews === "off" ? "off" : "whitelist";
  const artifact = asRecord(artifactJson);
  if (!artifact) return renderSourceAuthorityJsonAsLatex(artifactJson, "source_digest");
  if (isRecordedSourceAssessment(artifact) && recognizedSourceAuthoring(artifact.sourceAuthoring))
    return renderNativeSourceReader(artifact, "Source Digest", options);
  const state: RenderState = { activeObjects: new WeakSet<object>() };
  const body: string[] = [];
  const handled = new Set<string>();

  body.push(...renderDigestGlance(artifact));
  const section = (key: string, title: string, render: (value: unknown) => string[]): void => {
    if (!(key in artifact)) return;
    handled.add(key);
    body.push(`\\section*{${title}}`);
    try {
      body.push(...render(artifact[key]));
    } catch (error) {
      body.push(renderLiteralBlock(
        `[field could not be rendered: ${error instanceof Error ? error.message : String(error)}]`,
      ));
    }
  };

  section("status", isRecordedSourceAssessment(artifact) ? "Record status" : "Review status", renderDigestCode);
  section("conciseSummary", "Summary", (value) => renderDigestParagraph(value, previews));
  section("sourceRepresentation", "Source representation", renderDigestCode);
  section("physicalSystem", "Physical system", (value) => renderDigestParagraph(value, previews));
  section("mainQuestions", "Research questions", (value) => renderDigestList(value, "enumerate", false, previews));
  section("sourceClaims", "Claims made by the source", (value) => renderDigestList(value, "enumerate", false, previews));
  section("reusableInputs", "Reusable inputs", (value) => renderDigestList(value, "enumerate", false, previews));
  section("formulaLedgerPriorities", "Formula ledger priorities", (value) => renderDigestList(value, "itemize", false, previews));
  section("dataAndValidationAnchors", "Data and validation anchors", (value) => renderDigestList(value, "itemize", false, previews));
  section("limitationsAndUnknowns", "Limitations and unknowns", (value) => renderDigestList(value, "itemize", false, previews));
  section("calibrationAndInferenceAudit", "Calibration and inference audit", (value) => renderDigestAudit(value, state, previews));
  section("coverage", "Coverage", (value) => renderDigestCoverage(value, state, previews));
  section("reviewedFileParts", "Reviewed file parts", (value) => renderDigestList(value, "itemize", true, previews));
  section("nextStage", "Next stage", renderDigestCode);
  if (isRecordedSourceAssessment(artifact)) {
    // Native Source records carry the complete catalogue as well as the small
    // author response. Render actual math fields with the same bound preview
    // grammar as the Ledger; do not expand every nested audit key into a heading.
    const context: LedgerRenderContext = { ids: createLedgerIdentifierContext(artifact), previews,
      sourceFormulaPreviews: options?.sourceFormulaPreviews, transcriptions: [], recordedSourceAssessment: true };
    handled.add("equations"); handled.add("inlineMathEntries");
    body.push("\\section*{Source formula catalogue}");
    asArray(artifact.equations).forEach((entry, index) => body.push(...renderLedgerEquation(entry, index, context)));
    body.push(...renderLedgerInlineMath(artifact.inlineMathEntries, context));
    body.push("\\section*{Appendix: Complete additional record fields}");
    for (const key of sortedObjectKeys(artifact).filter(key => !handled.has(key))) {
      body.push(`\\subsection*{${stableHeading(key)}}`, renderStableLedgerLiteralBlock(completeAuditDisplayJson(artifact[key])));
    }
    body.push(...renderLedgerIdentifierMap(context), ...renderLedgerTranscriptionAppendix(context));
  } else body.push(...renderAdditionalAcceptedFields(artifact, handled, state));

  return [
    ...sourceAuthorityDocumentPreamble(),
    `\\section*{${escapeSourceAuthorityLatexText(SOURCE_AUTHORITY_TITLES.source_digest)}}`,
    `\\textit{${sourceAuthorityPresentationNotice(artifact)} Explicitly delimited mathematics may use a strict local preview allow-list; all other text remains literal.}\\par`,
    "\\hrule",
    "\\vspace{0.8em}",
    ...body,
    "\\end{document}",
    "",
  ].join("\n");
}

// ---------------------------------------------------------------------------
// Source Formula Ledger reader view.
// ---------------------------------------------------------------------------

interface LedgerIdentifierContext {
  /** Abbreviated display form of an identifier (recorded for the appendix map). */
  code(id: unknown): string;
  /** Every abbreviation used in the body, sorted: [short, full]. */
  abbreviations(): Array<[string, string]>;
}

const IDENTIFIER_LOCAL_SEPARATORS = ["__", ":"] as const;

// An identifier of the form "<chunkId>__<local>" or "<chunkId>:<local>" whose
// chunk prefix is one of coverage.reviewedChunkIds is shown as <local> in the
// body. A local part shared by several complete identifiers is never
// abbreviated. The appendix "Identifier map" restores every abbreviation.
function createLedgerIdentifierContext(artifact: Record<string, unknown>): LedgerIdentifierContext {
  const coverage = asRecord(artifact.coverage);
  const chunkIds = asArray(coverage?.reviewedChunkIds ?? (isRecordedSourceAssessment(artifact) ? coverage?.readChunkIds : undefined))
    .filter((entry): entry is string => typeof entry === "string" && entry.trim().length > 0)
    .sort((left, right) => right.length - left.length);
  const localOf = (id: string): string | undefined => {
    for (const chunkId of chunkIds) {
      for (const separator of IDENTIFIER_LOCAL_SEPARATORS) {
        const prefix = `${chunkId}${separator}`;
        if (id.startsWith(prefix) && id.length > prefix.length) return id.slice(prefix.length);
      }
    }
    return undefined;
  };

  const fullIdsByLocal = new Map<string, Set<string>>();
  // Identifiers without a reviewed-chunk prefix are shown complete. Their text
  // is reserved so no abbreviation can collide with them in the body.
  const reserved = new Set<string>();
  const consider = (value: unknown): void => {
    if (typeof value !== "string") return;
    const local = localOf(value);
    if (!local) {
      reserved.add(value);
      return;
    }
    const set = fullIdsByLocal.get(local) ?? new Set<string>();
    set.add(value);
    fullIdsByLocal.set(local, set);
  };
  const considerRecords = (value: unknown, listKeys: readonly string[] = []): void => {
    for (const entryValue of asArray(value)) {
      const entry = asRecord(entryValue);
      if (!entry) continue;
      consider(entry.id);
      for (const key of listKeys) asArray(entry[key]).forEach(consider);
    }
  };
  considerRecords(artifact.equations);
  considerRecords(artifact.inlineMathEntries);
  considerRecords(artifact.parametersAndQuantities, ["provenanceIds"]);
  considerRecords(artifact.statementsAndConstraints, ["provenanceIds"]);
  for (const tableValue of asArray(artifact.reportedTables)) {
    const table = asRecord(tableValue);
    if (!table) continue;
    consider(table.id);
    considerRecords(table.rows, ["provenanceIds"]);
  }
  considerRecords(artifact.calibrationAndInferenceProvenance, [
    "parameterIds",
    "dependentQuantityOrStatementIds",
  ]);
  considerRecords(artifact.sourceConsistencyFindings);
  const ambiguous = new Set(
    Array.from(fullIdsByLocal.entries())
      .filter(([local, fullIds]) => fullIds.size > 1 || reserved.has(local))
      .map(([local]) => local),
  );

  const used = new Map<string, string>();
  return {
    code(id: unknown): string {
      if (typeof id === "string") {
        const local = localOf(id);
        if (local && !ambiguous.has(local) && !reserved.has(local)) {
          used.set(local, id);
          return stableCode(local);
        }
      }
      return stableCode(id);
    },
    abbreviations(): Array<[string, string]> {
      return Array.from(used.entries()).sort(([left], [right]) => (left < right ? -1 : left > right ? 1 : 0));
    },
  };
}

interface LedgerRenderContext {
  ids: LedgerIdentifierContext;
  previews: SourceFormulaPreviewMode;
  sourceFormulaPreviews?: SourceAuthorityRenderOptions["sourceFormulaPreviews"];
  /** Appendix lines: literal source-exact transcriptions in body order. */
  transcriptions: string[];
  recordedSourceAssessment?: boolean;
}

/** Print every field of an entry that the semantic view did not place explicitly. */
function renderEntryExtras(entry: Record<string, unknown>, known: ReadonlySet<string>): string[] {
  const extras = Object.keys(entry).filter((key) => !known.has(key)).sort();
  if (!extras.length) return [];
  return [
    `\\textbf{Additional fields:} ${extras
      .map((key) => `${stableHeading(key)} = ${stableValue(entry[key])}`)
      .join("; ")}.\\par`,
  ];
}

function inlineEntryExtras(entry: Record<string, unknown>, known: ReadonlySet<string>): string {
  return renderEntryExtras(entry, known).map((line) => ` ${line.replace(/\\par$/, "")}`).join("");
}

function displayedLedgerEffectiveStatus(record: Record<string, unknown>): unknown {
  if (record.effectiveExecutableStatus !== undefined) {
    return record.effectiveExecutableStatus;
  }
  const declared = typeof record.executableStatus === "string"
    ? record.executableStatus.trim()
    : "";
  if (!declared) return "[not materialized]";
  return declared === "executable" && Array.isArray(record.missingItems) && record.missingItems.length
    ? "partial"
    : declared;
}

function renderLedgerGlance(artifact: Record<string, unknown>): string[] {
  const recorded = isRecordedSourceAssessment(artifact);
  const coverage = asRecord(artifact.coverage);
  const countCell = (value: unknown): string =>
    value === undefined ? "\\textit{not recorded}" : Array.isArray(value) ? String(value.length) : stableCellValue(value);
  const statusCounts = new Map<string, number>();
  for (const entryValue of [...asArray(artifact.equations), ...asArray(artifact.inlineMathEntries)]) {
    const row = asRecord(entryValue) ?? {};
    const key = collapseWhitespace(recorded ? row.assessmentStatus : displayedLedgerEffectiveStatus(row));
    statusCounts.set(key, (statusCounts.get(key) ?? 0) + 1);
  }
  const statusDistribution = statusCounts.size
    ? Array.from(statusCounts.entries())
        .sort(([left], [right]) => (left < right ? -1 : left > right ? 1 : 0))
        .map(([status, count]) => `${stableCellCode(status)} ${count}`)
        .join("; ")
    : "\\textit{none}";
  const baselineKey = consumedAliasKey(artifact, BASELINE_ROOT_ALIASES);
  const baseline = baselineKey === undefined ? undefined : artifact[baselineKey];
  const baselineRecord = asRecord(baseline);
  const readinessKey = baselineRecord ? consumedAliasKey(baselineRecord, BASELINE_READINESS_ALIASES) : undefined;
  const baselineStatus = baselineRecord
    ? stableCellCode(readinessKey === undefined ? undefined : baselineRecord[readinessKey])
    : baseline === undefined
      ? "\\textit{not recorded}"
      : stableCellValue(baseline);
  return renderGlanceTable([
    ["Equations", countCell(artifact.equations)],
    ["Inline mathematics entries", countCell(artifact.inlineMathEntries)],
    ["Parameters and quantities", countCell(artifact.parametersAndQuantities)],
    ["Statements and constraints", countCell(artifact.statementsAndConstraints)],
    ["Reported tables", countCell(artifact.reportedTables)],
    ["Provenance groups", countCell(artifact.calibrationAndInferenceProvenance)],
    ["Source consistency findings", countCell(artifact.sourceConsistencyFindings)],
    ["Unresolved material entries", countCell(coverage?.unresolvedMaterial)],
    [recorded ? "Source assessment status" : "Effective executable status", statusDistribution],
    ["Baseline reproducibility status", baselineStatus],
  ]);
}

const COVERAGE_KNOWN_FIELDS = new Set(["reviewedChunkIds", "reviewedMaterial", "unresolvedMaterial"]);

function renderLedgerOverview(artifact: Record<string, unknown>): string[] {
  const coverage = asRecord(artifact.coverage) ?? {};
  return [
    "\\section*{Overview}",
    `\\textbf{Status:} ${stableCode(artifact.status)}\\par`,
    `\\textbf{Next stage:} ${stableCode(artifact.nextStage)}\\par`,
    ...renderLedgerGlance(artifact),
    ...renderCompactStringList("Source representations", artifact.sourceRepresentations),
    "\\section*{Coverage}",
    ...(artifact.coverage !== undefined && !asRecord(artifact.coverage)
      ? [`${stableValue(artifact.coverage)}\\par`]
      : []),
    ...renderCompactStringList("Reviewed chunk IDs", coverage.reviewedChunkIds),
    ...renderCompactStringList("Reviewed material", coverage.reviewedMaterial),
    ...renderCompactStringList("Unresolved material", coverage.unresolvedMaterial),
    ...renderEntryExtras(coverage, COVERAGE_KNOWN_FIELDS),
  ];
}

/**
 * The first present key of an alias list is the one the semantic view prints.
 * Only that key counts as "placed": every other alias that is also present is
 * printed with the entry's additional fields, so no accepted value is lost.
 */
function consumedAliasKey(entry: Record<string, unknown>, aliases: readonly string[]): string | undefined {
  return aliases.find((key) => key in entry);
}

function knownFieldsWithAlias(base: ReadonlySet<string>, consumed: string | undefined): Set<string> {
  const known = new Set(base);
  if (consumed !== undefined) known.add(consumed);
  return known;
}

const SYMBOL_KNOWN_FIELDS = new Set(["symbol"]);
const SYMBOL_MEANING_ALIASES = ["sourceMeaning", "meaning"] as const;

function renderLedgerSymbols(value: unknown, previews: SourceFormulaPreviewMode): string[] {
  const lines = ["\\textbf{Symbols:}\\par"];
  if (!Array.isArray(value) && value !== undefined) return [...lines, `${stableValue(value)}\\par`];
  const symbols = asArray(value);
  if (!symbols.length) return [...lines, "\\textit{None recorded.}\\par"];
  lines.push("\\begin{itemize}", COMPACT_LIST_ITEM_SEPARATION);
  for (const symbolValue of symbols) {
    const symbol = asRecord(symbolValue);
    if (!symbol) {
      lines.push(renderListItem(stableValue(symbolValue)));
      continue;
    }
    const meaningKey = consumedAliasKey(symbol, SYMBOL_MEANING_ALIASES);
    const known = knownFieldsWithAlias(SYMBOL_KNOWN_FIELDS, meaningKey);
    const extras = Object.keys(symbol).filter((key) => !known.has(key)).sort();
    lines.push(renderListItem(
      `${renderLedgerMathField(symbol.symbol, stableCode, previews)} --- ${stableProseText(meaningKey === undefined ? undefined : symbol[meaningKey])}` +
        (extras.length
          ? ` (${extras.map((key) => `${stableHeading(key)}: ${stableValue(symbol[key])}`).join("; ")})`
          : ""),
    ));
  }
  lines.push("\\end{itemize}");
  return lines;
}

const EQUATION_KNOWN_FIELDS = new Set([
  "id", "sourceChunkId", "displayIndexInChunk", "environmentKind", "executableStatus",
  "effectiveExecutableStatus", "sourceLocation", "role", "sourceExactTex",
  "sourceFaithfulExpression", "symbols", "missingItems",
]);

function renderLedgerEquation(value: unknown, index: number, context: LedgerRenderContext): string[] {
  const equation = asRecord(value) ?? {};
  const sourceExactTex = typeof equation.sourceExactTex === "string" ? equation.sourceExactTex : "";
  const preview = context.previews === "off"
    ? undefined
    : buildSafeSourceFormulaPreview(ledgerPreviewInput(equation, context), equation.environmentKind);
  const shortId = context.ids.code(equation.id);
  const title = `Equation ${index + 1} (${shortId})`;
  const lines = [
    "\\pagebreak[2]",
    // Reserve room for the heading, provenance and the beginning of its math;
    // an isolated equation title at a page foot makes the preview hard to use.
    "\\Needspace{20\\baselineskip}",
    `\\subsection*{${title}}`,
    `\\textbf{ID:} ${shortId}\\quad ` +
      `\\textbf{Source chunk:} ${stableCode(equation.sourceChunkId)}\\quad ` +
      `\\textbf{Display index:} ${stableValue(equation.displayIndexInChunk)}\\par`,
    `\\textbf{Environment:} ${stableCode(equation.environmentKind)}\\quad ` +
      `\\textbf{Declared executable status:} ${stableCode(equation.executableStatus ?? (context.recordedSourceAssessment ? "not assessed" : undefined))}\\quad ` +
      (context.recordedSourceAssessment
        ? `\\textbf{Assessment status:} ${stableCode(equation.assessmentStatus)}\\quad \\textbf{Scientific review:} ${stableCode(equation.scientificReview)}\\par`
        : `\\textbf{Effective executable status:} ${stableCode(displayedLedgerEffectiveStatus(equation))}\\par`),
    `\\textbf{Source location:} ${stableValue(equation.sourceLocation ?? (context.recordedSourceAssessment ? "See source chunk and display index above." : undefined))}\\par`,
    `\\textbf{Role:} ${stableValue(equation.role ?? (context.recordedSourceAssessment ? "not assessed" : undefined))}\\par`,
  ];

  if (preview) {
    lines.push(...renderPreviewBlock(preview));
  } else {
    lines.push(previewOmittedNotice(context.previews, "display"));
  }
  if (typeof equation.sourceFaithfulExpression === "string" && equation.sourceFaithfulExpression) {
    lines.push(
      "\\textit{Source-faithful expression (literal):}\\par",
      renderStableLedgerLiteralBlock(equation.sourceFaithfulExpression),
    );
  } else if (equation.sourceFaithfulExpression !== undefined && equation.sourceFaithfulExpression !== "") {
    lines.push(`\\textbf{Source-faithful expression:} ${stableValue(equation.sourceFaithfulExpression)}\\par`);
  }
  lines.push(...renderLedgerSymbols(equation.symbols, context.previews));
  lines.push(`\\textbf{Missing items:} ${context.recordedSourceAssessment && equation.missingItems === undefined ? "not assessed" : renderInlineArray(equation.missingItems)}\\par`);
  lines.push(...renderEntryExtras(equation, context.recordedSourceAssessment
    ? new Set([...EQUATION_KNOWN_FIELDS, "assessmentStatus", "scientificReview"]) : EQUATION_KNOWN_FIELDS));

  context.transcriptions.push(
    `\\textbf{${title}}\\par`,
    renderStableLedgerLiteralBlock(sourceExactTex || "[sourceExactTex missing]"),
  );
  return lines;
}

const INLINE_KNOWN_FIELDS = new Set([
  "id", "executableStatus", "effectiveExecutableStatus",
  "sourceLocation", "role", "missingItems", "sourceExactTex", "symbols", "sourceChunkId",
  "inlineIndexInChunk", "sourcePartPath", "sourceStartOffset", "sourceEndOffset",
]);
const INLINE_DELIMITER_ALIASES = ["delimiterKind", "environmentKind"] as const;

function ledgerPreviewInput(entry: Record<string, unknown>, context: LedgerRenderContext): unknown {
  if (!context.sourceFormulaPreviews) return entry.sourceExactTex;
  const bound = context.sourceFormulaPreviews.get(String(entry.id));
  // A missing/ambiguous expansion must not fall back to a redefined command's
  // standard meaning. The original remains in the literal transcription.
  return bound?.sourceExactTex === entry.sourceExactTex ? bound?.previewTex : undefined;
}

function renderLedgerInlineMath(value: unknown, context: LedgerRenderContext): string[] {
  const entries = asArray(value);
  const lines = ["\\section*{Inline mathematics}"];
  if (!Array.isArray(value) && value !== undefined) return [...lines, `${stableValue(value)}\\par`];
  if (!entries.length) return [...lines, "\\textit{None recorded.}\\par"];
  lines.push("\\begin{enumerate}", "\\setlength{\\itemsep}{0.32em}");
  for (const [index, entryValue] of entries.entries()) {
    const entry = asRecord(entryValue) ?? {};
    const sourceExactTex = typeof entry.sourceExactTex === "string" ? entry.sourceExactTex : "";
    const preview = context.previews === "off"
      ? undefined
      : buildSafeSourceFormulaPreview(ledgerPreviewInput(entry, context), "equation");
    const shortId = context.ids.code(entry.id);
    const delimiterKey = consumedAliasKey(entry, INLINE_DELIMITER_ALIASES);
    lines.push(
      `\\item ${shortId} --- \\textbf{role:} ${stableValue(entry.role ?? (context.recordedSourceAssessment ? "not assessed" : undefined))}; ` +
        (context.recordedSourceAssessment
          ? `\\textbf{assessment status:} ${stableCode(entry.assessmentStatus)}; \\textbf{scientific review:} ${stableCode(entry.scientificReview)}; \\textbf{declared executable status:} ${stableCode(entry.executableStatus ?? "not assessed")}; `
          : `\\textbf{declared/effective status:} ${stableCode(entry.executableStatus)} / ${stableCode(displayedLedgerEffectiveStatus(entry))}; `) +
        `\\textbf{delimiter:} ${stableCode(delimiterKey === undefined ? undefined : entry[delimiterKey])}.\\par`,
      `\\textbf{Location:} ${stableValue(entry.sourceLocation ?? (context.recordedSourceAssessment ? "See source coordinates below." : undefined))}; ` +
        `\\textbf{missing:} ${context.recordedSourceAssessment && entry.missingItems === undefined ? "not assessed" : renderInlineArray(entry.missingItems)}.\\par`,
    );
    const sourcePart: string[] = [];
    if (entry.sourceChunkId !== undefined) sourcePart.push(`\\textbf{chunk:} ${stableCode(entry.sourceChunkId)}`);
    if (entry.inlineIndexInChunk !== undefined) {
      sourcePart.push(`\\textbf{inline index:} ${stableValue(entry.inlineIndexInChunk)}`);
    }
    if (entry.sourcePartPath !== undefined) sourcePart.push(`\\textbf{part:} ${stableCode(entry.sourcePartPath)}`);
    if (entry.sourceStartOffset !== undefined || entry.sourceEndOffset !== undefined) {
      sourcePart.push(
        `\\textbf{offsets:} ${stableValue(entry.sourceStartOffset)}--${stableValue(entry.sourceEndOffset)}`,
      );
    }
    if (sourcePart.length) lines.push(`${sourcePart.join("; ")}.\\par`);
    if (preview) {
      lines.push(...renderPreviewBlock(preview));
    } else {
      lines.push(previewOmittedNotice(context.previews, "inline"));
    }
    if (entry.symbols !== undefined) lines.push(...renderLedgerSymbols(entry.symbols, context.previews));
    lines.push(...renderEntryExtras(entry, knownFieldsWithAlias(context.recordedSourceAssessment
      ? new Set([...INLINE_KNOWN_FIELDS, "assessmentStatus", "scientificReview"]) : INLINE_KNOWN_FIELDS, delimiterKey)));
    context.transcriptions.push(
      `\\textbf{Inline entry ${index + 1} (${shortId})}\\par`,
      renderStableLedgerLiteralBlock(sourceExactTex || "[sourceExactTex missing]"),
    );
  }
  lines.push("\\end{enumerate}");
  return lines;
}

const REPORTED_TABLE_KNOWN_FIELDS = new Set(["id", "sourceLocation", "rows"]);
const REPORTED_TABLE_TITLE_ALIASES = ["title", "caption"] as const;
const REPORTED_TABLE_COLUMNS_ALIASES = ["columns", "columnNames", "headers"] as const;
const REPORTED_TABLE_CELL_KNOWN_FIELDS = new Set(["columnId", "valueOrExpression"]);
const REPORTED_TABLE_ROW_KNOWN_FIELDS = new Set([
  "id", "cells", "sourceLocation", "role", "computationalUse", "sourceAuthorityRole",
  "extrapolationUse", "provenanceIds",
]);
const REPORTED_TABLE_COLUMN_KNOWN_FIELDS = new Set(["id", "label", "unit"]);

function renderLedgerReportedTables(value: unknown, context: LedgerRenderContext): string[] {
  const tables = asArray(value);
  const lines = ["\\section*{Reported tables}"];
  if (!Array.isArray(value) && value !== undefined) return [...lines, `${stableValue(value)}\\par`];
  if (!tables.length) return [...lines, "\\textit{None recorded.}\\par"];
  for (const [tableIndex, tableValue] of tables.entries()) {
    const table = asRecord(tableValue) ?? {};
    const titleKey = consumedAliasKey(table, REPORTED_TABLE_TITLE_ALIASES);
    const columnsKey = consumedAliasKey(table, REPORTED_TABLE_COLUMNS_ALIASES);
    lines.push(
      `\\subsection*{Reported table ${tableIndex + 1} (${context.ids.code(table.id)})}`,
      `\\textbf{ID:} ${context.ids.code(table.id)}; ` +
        `\\textbf{title/caption:} ${stableValue(titleKey === undefined ? undefined : table[titleKey])}.\\par`,
      `\\textbf{Location:} ${stableValue(table.sourceLocation)}.\\par`,
    );
    const columns = asArray(columnsKey === undefined ? undefined : table[columnsKey]);
    const renderedColumns = columns.map((columnValue) => {
      const column = asRecord(columnValue);
      if (!column) return stableValue(columnValue);
      const unit = column.unit === undefined || String(column.unit).trim() === ""
        ? ""
        : ` [${renderLedgerMathField(column.unit, stableInline, context.previews)}]`;
      const extras = Object.keys(column).filter((key) => !REPORTED_TABLE_COLUMN_KNOWN_FIELDS.has(key)).sort();
      return `${stableCode(column.id)}: ${renderLedgerMathField(column.label, stableInline, context.previews)}${unit}` +
        (extras.length
          ? ` (${extras.map((key) => `${stableHeading(key)}: ${stableValue(column[key])}`).join("; ")})`
          : "");
    });
    const columnsValue = columnsKey === undefined ? undefined : table[columnsKey];
    lines.push(
      `\\textbf{Columns:} ${
        columnsValue !== undefined && !Array.isArray(columnsValue)
          ? stableValue(columnsValue)
          : renderedColumns.length ? renderedColumns.join("; ") : "\\textit{none}"
      }.\\par`,
    );
    lines.push(...renderEntryExtras(
      table,
      knownFieldsWithAlias(knownFieldsWithAlias(REPORTED_TABLE_KNOWN_FIELDS, titleKey), columnsKey),
    ));
    const rows = asArray(table.rows);
    if (!rows.length) {
      lines.push("\\textit{No rows recorded.}\\par");
      continue;
    }
    lines.push("\\begin{itemize}", "\\setlength{\\itemsep}{0.16em}", "\\small");
    for (const [rowIndex, rowValue] of rows.entries()) {
      const row = asRecord(rowValue);
      const rowId = row?.id ?? `row-${rowIndex + 1}`;
      if (!row) {
        lines.push(`\\item \\textbf{${stableCode(rowId)}}: ${stableValue(rowValue)}`);
        continue;
      }
      const cells = asArray(row.cells).map((cellValue) => {
        const cell = asRecord(cellValue);
        return cell
          ? `${stableCode(cell.columnId)}=${renderLedgerMathField(cell.valueOrExpression, stableInline, context.previews)}` +
            inlineEntryExtras(cell, REPORTED_TABLE_CELL_KNOWN_FIELDS)
          : stableValue(cellValue);
      });
      lines.push(
        `\\item \\textbf{${context.ids.code(rowId)}}: ${cells.length ? cells.join("; ") : "\\textit{no cells}"}.\\par ` +
          `\\textbf{Location/role:} ${stableValue(row.sourceLocation)} / ${stableValue(row.role)}; ` +
          `\\textbf{use/authority/extrapolation:} ${stableCode(row.computationalUse)} / ` +
          `${stableCode(row.sourceAuthorityRole)} / ${stableCode(row.extrapolationUse)}; ` +
          `\\textbf{provenance IDs:} ${renderInlineArray(row.provenanceIds, context.ids.code)}.` +
          inlineEntryExtras(row, REPORTED_TABLE_ROW_KNOWN_FIELDS),
      );
    }
    lines.push("\\end{itemize}");
  }
  return lines;
}

const BASELINE_ROOT_ALIASES = [
  "baselineReproducibility", "baselineReproducibilityReadiness", "reproducibilityReadiness",
] as const;
const BASELINE_READINESS_ALIASES = ["readiness", "status", "level"] as const;
const BASELINE_REASONS_ALIASES = ["reasons", "reasonCodes", "limitations"] as const;

function renderLedgerBaselineReproducibility(value: unknown): string[] {
  const lines = ["\\section*{Baseline reproducibility}"];
  if (value === undefined) return [...lines, "\\textit{Not recorded.}\\par"];
  const record = asRecord(value);
  if (!record) return [...lines, `${stableValue(value)}\\par`];
  const readinessKey = consumedAliasKey(record, BASELINE_READINESS_ALIASES);
  const readiness = readinessKey === undefined ? undefined : record[readinessKey];
  lines.push(`\\textbf{Readiness:} ${stableCode(readiness)}\\par`);
  const reasonsKey = consumedAliasKey(record, BASELINE_REASONS_ALIASES);
  const reasons = reasonsKey === undefined ? undefined : record[reasonsKey];
  lines.push(...renderCompactStringList(
    "Reasons",
    Array.isArray(reasons) || reasons === undefined ? reasons : [reasons],
  ));
  const known = knownFieldsWithAlias(knownFieldsWithAlias(new Set<string>(), readinessKey), reasonsKey);
  const extras = Object.fromEntries(Object.entries(record).filter(([key]) => !known.has(key)));
  if (Object.keys(extras).length) {
    lines.push("\\subsection*{Additional reproducibility fields}", renderStableLedgerLiteralBlock(deterministicDisplayJson(extras)));
  }
  return lines;
}

const FINDING_KNOWN_FIELDS = new Set(["id", "classification", "finding", "sourceLocations"]);

function renderLedgerSourceConsistencyFindings(value: unknown, context: LedgerRenderContext): string[] {
  const findings = asArray(value);
  const lines = ["\\section*{Source consistency findings}"];
  if (!Array.isArray(value) && value !== undefined) return [...lines, `${stableValue(value)}\\par`];
  if (!findings.length) return [...lines, "\\textit{None recorded.}\\par"];
  lines.push("\\begin{enumerate}", "\\setlength{\\itemsep}{0.32em}");
  for (const findingValue of findings) {
    const finding = asRecord(findingValue) ?? {};
    lines.push(
      `\\item \\textbf{ID:} ${context.ids.code(finding.id)}; ` +
        `\\textbf{classification:} ${stableCode(finding.classification)}.\\par`,
      `${stableValue(finding.finding)}\\par`,
      `\\textbf{Source locations:} ${renderInlineArray(finding.sourceLocations)}.`,
      ...renderEntryExtras(finding, FINDING_KNOWN_FIELDS),
    );
  }
  lines.push("\\end{enumerate}");
  return lines;
}

const LEDGER_KNOWN_ROOT_FIELDS = new Set([
  "status", "sourceRepresentations", "coverage", "equations", "inlineMathEntries",
  "parametersAndQuantities", "statementsAndConstraints", "reportedTables",
  "calibrationAndInferenceProvenance",
  "sourceConsistencyFindings", "downstreamUseRules", "nextStage",
]);

function renderLedgerExtensionAppendix(artifact: Record<string, unknown>): string[] {
  const known = knownFieldsWithAlias(LEDGER_KNOWN_ROOT_FIELDS, consumedAliasKey(artifact, BASELINE_ROOT_ALIASES));
  const extensions = Object.entries(artifact).filter(([key]) => !known.has(key));
  if (!extensions.length) return [];
  const lines = ["\\section*{Additional accepted fields}"];
  for (const [key, value] of extensions.sort(([left], [right]) => left.localeCompare(right))) {
    lines.push(`\\subsection*{${stableHeading(key)}}`, renderStableLedgerLiteralBlock(isRecordedSourceAssessment(artifact)
      ? completeAuditDisplayJson(value) : deterministicDisplayJson(value)));
  }
  return lines;
}

const PARAMETER_KNOWN_FIELDS = new Set([
  "id", "symbol", "valueOrExpression", "unit", "sourceProvenanceClass", "sourceAuthorityRole",
  "extrapolationUse", "computationalUse", "sourceLocation", "role", "provenanceIds",
]);

// The Value column is only 14% of the page width. Prefer a deterministic
// full-width detail over shrinking a long source expression into unreadable
// microtype. This is placement only: the original value is printed in full.
const PARAMETER_TABLE_VALUE_MAX_CHARS = 32;

function parameterValueNeedsFullWidth(value: unknown): boolean {
  const text = typeof value === "string" ? value : deterministicDisplayJson(value);
  return typeof text === "string" &&
    (text.length > PARAMETER_TABLE_VALUE_MAX_CHARS || /[\r\n]/.test(text));
}

function parameterValueLayout(value: unknown, index: number, previews: SourceFormulaPreviewMode): {
  cell: string;
  fullWidth: boolean;
} {
  const rendered = renderLedgerMathField(value, stableCellValue, previews);
  // Display paragraphs must never enter the single-line measurement box.
  if (parameterValueNeedsFullWidth(value) || /\\par\b/.test(rendered)) {
    return { cell: `\\textit{See detail ${index + 1}}`, fullWidth: true };
  }
  if (rendered.includes("\\APSourceFitMath{")) {
    return { cell: `\\APSourceParameterValue{${index + 1}}{${rendered}}`, fullWidth: true };
  }
  return { cell: rendered, fullWidth: false };
}

function renderLedgerParameters(value: unknown, context: LedgerRenderContext): string[] {
  const entries = asArray(value);
  const lines = ["\\section*{Parameters and quantities}"];
  if (!Array.isArray(value) && value !== undefined) return [...lines, `${stableValue(value)}\\par`];
  if (!entries.length) return [...lines, "\\textit{None recorded.}\\par"];
  const columnSpec = `@{}${[
    textColumn("0.09"), textColumn("0.14"), textColumn("0.12"), textColumn("0.11"),
    textColumn("0.14"), textColumn("0.14"), textColumn("0.11"),
  ].join("")}@{}`;
  const header = "\\textbf{Symbol} & \\textbf{Value} & \\textbf{Unit} & \\textbf{Class} & " +
    "\\textbf{Authority} & \\textbf{Extrapolation} & \\textbf{Use}\\tabularnewline";
  lines.push(
    "\\begingroup\\small\\setlength{\\tabcolsep}{3pt}",
    `\\begin{longtable}{${columnSpec}}`,
    ...renderLongtableHead(header),
  );
  for (const [entryIndex, entryValue] of entries.entries()) {
    const entry = asRecord(entryValue);
    if (!entry) {
      lines.push(`${stableCellValue(entryValue)} & & & & & & \\tabularnewline`);
      continue;
    }
    const valueCell = parameterValueLayout(entry.valueOrExpression, entryIndex, context.previews).cell;
    lines.push(
      `${renderLedgerMathField(entry.symbol, stableParameterSymbol, context.previews)} & ` +
        `${valueCell} & ` +
        // Absence is a presentation fact, not an inferred physical unit.
        `${entry.unit === undefined ? "not recorded" : renderLedgerMathField(entry.unit, stableCellValue, context.previews)} & ` +
        `${stableCellCode(entry.sourceProvenanceClass)} & ${stableCellCode(entry.sourceAuthorityRole)} & ` +
        `${stableCellCode(entry.extrapolationUse)} & ${stableCellCode(entry.computationalUse)}\\tabularnewline`,
    );
  }
  lines.push("\\end{longtable}", "\\endgroup");
  // Standard sectioning keeps this heading with the first list item, including
  // when longtable ends at a page foot. No additional package is required.
  lines.push("\\subsection*{\\normalsize\\textbf{Parameter details:}}", "\\begin{itemize}", COMPACT_LIST_ITEM_SEPARATION, "\\small");
  for (const [entryIndex, entryValue] of entries.entries()) {
    const entry = asRecord(entryValue);
    if (!entry) {
      lines.push(renderListItem(stableValue(entryValue)));
      continue;
    }
    const fullWidthValue = parameterValueLayout(entry.valueOrExpression, entryIndex, context.previews).fullWidth;
    lines.push(renderListItem(
      (fullWidthValue ? `\\textbf{Detail ${entryIndex + 1}:} ` : "") +
      `${context.ids.code(entry.id)} (${renderLedgerMathField(entry.symbol, stableCode, context.previews)}): ` +
        `\\textbf{location:} ${stableValue(entry.sourceLocation)}; ` +
        `\\textbf{role:} ${stableValue(entry.role)}; ` +
        `\\textbf{provenance IDs:} ${renderInlineArray(entry.provenanceIds, context.ids.code)}.` +
        inlineEntryExtras(entry, PARAMETER_KNOWN_FIELDS),
    ));
    if (fullWidthValue) {
      lines.push(
        "\\par\\noindent\\textbf{Full source value:}\\par\\noindent " +
          `${renderLedgerMathField(entry.valueOrExpression, stableValue, context.previews)}\\par`,
      );
    }
  }
  lines.push("\\end{itemize}");
  return lines;
}

const STATEMENT_KNOWN_FIELDS = new Set([
  "id", "classification", "downstreamSensitivityCheck", "statement", "sourceLocation", "provenanceIds",
]);

function renderLedgerStatements(value: unknown, context: LedgerRenderContext): string[] {
  const entries = asArray(value);
  const lines = ["\\section*{Statements and constraints}"];
  if (!Array.isArray(value) && value !== undefined) return [...lines, `${stableValue(value)}\\par`];
  if (!entries.length) return [...lines, "\\textit{None recorded.}\\par"];
  lines.push("\\begin{enumerate}", "\\setlength{\\itemsep}{0.38em}");
  for (const entryValue of entries) {
    const entry = asRecord(entryValue);
    if (!entry) {
      lines.push(renderListItem(stableValue(entryValue)));
      continue;
    }
    lines.push(
      renderListItem(
        (context.recordedSourceAssessment
          ? `[${stableCode(entry.assessmentStatus ?? "not assessed")}; scientific review: ${stableCode(entry.scientificReview ?? "not performed")}] `
          : `[${stableCode(entry.classification)}, ${stableCode(entry.downstreamSensitivityCheck)}] `) +
          `${stableValue(entry.statement)} (${stableValue(entry.sourceLocation)})\\par`,
      ),
      `\\textbf{ID:} ${context.ids.code(entry.id)}; ` +
        (context.recordedSourceAssessment ? `\\textbf{Source note:} ${stableCode(entry.noteRef ?? "not recorded")}.`
          : `\\textbf{provenance IDs:} ${renderInlineArray(entry.provenanceIds, context.ids.code)}.`),
      ...renderEntryExtras(entry, context.recordedSourceAssessment
        ? new Set([...STATEMENT_KNOWN_FIELDS, "assessmentStatus", "scientificReview", "noteRef", "sourceChunkId"]) : STATEMENT_KNOWN_FIELDS),
    );
  }
  lines.push("\\end{enumerate}");
  return lines;
}

const PROVENANCE_KNOWN_FIELDS = new Set([
  "id", "methodType", "sourceLocation", "sourceAuthorityRole", "extrapolationUse",
  "parameterIds", "dependentQuantityOrStatementIds", "authorityDimensions",
]);
const AUTHORITY_DIMENSION_KNOWN_FIELDS = new Set([
  "sourceStatus", "detail", "sourceLocation", "unresolvedMaterialTag",
]);

function renderLedgerAuthorityDimensions(value: unknown): string[] {
  if (value === undefined) return [];
  const dimensions = asRecord(value);
  if (!dimensions) return [`\\textbf{Authority dimensions:} ${stableValue(value)}\\par`];
  const keys = Object.keys(dimensions).sort();
  if (!keys.length) return ["\\textbf{Authority dimensions:} \\textit{[empty object]}\\par"];
  const header = "\\textbf{Dimension} & \\textbf{Status} & \\textbf{Tag}\\tabularnewline";
  const lines = [
    "\\textbf{Authority dimensions:}\\par",
    "\\begingroup\\small",
    `\\begin{longtable}{@{}${textColumn("0.30")}${textColumn("0.14")}${textColumn("0.50")}@{}}`,
    ...renderLongtableHead(header),
  ];
  for (const key of keys) {
    const dimension = asRecord(dimensions[key]);
    lines.push(dimension
      ? `${stableCellText(collapseWhitespace(key))} & ${stableCellCode(dimension.sourceStatus)} & ${stableCellCode(dimension.unresolvedMaterialTag)}\\tabularnewline`
      : `${stableCellText(collapseWhitespace(key))} & & \\tabularnewline`);
  }
  lines.push("\\end{longtable}", "\\endgroup", "\\begin{itemize}", "\\setlength{\\itemsep}{0.22em}");
  for (const key of keys) {
    const dimension = asRecord(dimensions[key]);
    if (!dimension) {
      lines.push(renderListItem(`\\textbf{${stableHeading(key)}}: ${stableValue(dimensions[key])}`));
      continue;
    }
    lines.push(renderListItem(
      `\\textbf{${stableHeading(key)}}: ${stableValue(dimension.detail)} ` +
        `\\textbf{Location:} ${stableValue(dimension.sourceLocation)}.` +
        inlineEntryExtras(dimension, AUTHORITY_DIMENSION_KNOWN_FIELDS),
    ));
  }
  lines.push("\\end{itemize}");
  return lines;
}

function renderLedgerProvenance(value: unknown, context: LedgerRenderContext): string[] {
  const entries = asArray(value);
  const lines = ["\\section*{Calibration and inference provenance}"];
  if (!Array.isArray(value) && value !== undefined) return [...lines, `${stableValue(value)}\\par`];
  if (!entries.length) return [...lines, "\\textit{Not applicable or none recorded.}\\par"];
  for (const [index, entryValue] of entries.entries()) {
    const entry = asRecord(entryValue) ?? {};
    lines.push(
      `\\subsection*{Provenance ${index + 1} (${context.ids.code(entry.id)})}`,
      `\\textbf{ID:} ${context.ids.code(entry.id)}\\quad ` +
        `\\textbf{Method type:} ${stableCode(entry.methodType)}\\par`,
      `\\textbf{Location:} ${stableValue(entry.sourceLocation)}\\par`,
      `\\textbf{Source authority role:} ${stableCode(entry.sourceAuthorityRole)}\\quad ` +
        `\\textbf{Extrapolation use:} ${stableCode(entry.extrapolationUse)}\\par`,
      ...renderCompactCodeList("Parameter IDs", entry.parameterIds, context.ids.code),
      ...renderCompactCodeList("Dependent IDs", entry.dependentQuantityOrStatementIds, context.ids.code),
      ...renderLedgerAuthorityDimensions(entry.authorityDimensions),
      ...renderEntryExtras(entry, PROVENANCE_KNOWN_FIELDS),
    );
  }
  return lines;
}

function renderLedgerIdentifierMap(context: LedgerRenderContext): string[] {
  const abbreviations = context.ids.abbreviations();
  if (!abbreviations.length) return [];
  const header = "\\textbf{Short} & \\textbf{Complete identifier}\\tabularnewline";
  const lines = [
    "\\section*{Appendix: Identifier map}",
    "\\textit{Identifiers abbreviated in the body (chunk prefix removed) and their complete form in the accepted JSON.}\\par",
    "\\begingroup\\small",
    `\\begin{longtable}{@{}${textColumn("0.30")}${textColumn("0.64")}@{}}`,
    ...renderLongtableHead(header),
  ];
  for (const [short, full] of abbreviations) {
    lines.push(`${stableCellCode(short)} & ${stableCellCode(full)}\\tabularnewline`);
  }
  lines.push("\\end{longtable}", "\\endgroup");
  return lines;
}

function renderLedgerTranscriptionAppendix(context: LedgerRenderContext): string[] {
  if (!context.transcriptions.length) return [];
  return [
    "\\section*{Appendix: Source-exact TeX transcriptions}",
    "\\textit{Source-exact TeX (literal, authoritative transcription retained in canonical JSON). Every value is printed as inert text and is never executed.}\\par",
    ...context.transcriptions,
  ];
}

function renderSourceFormulaLedgerDocument(
  artifactJson: unknown,
  options?: SourceAuthorityRenderOptions,
): string {
  const native = asRecord(artifactJson);
  if (native && isRecordedSourceAssessment(native) && recognizedSourceAuthoring(native.sourceAuthoring))
    return renderNativeSourceReader(native, "Source Formula Ledger", options);
  const previews: SourceFormulaPreviewMode = options?.formulaPreviews === "off" ? "off" : "whitelist";
  const artifact = asRecord(artifactJson);
  const body: string[] = [];
  if (!artifact) {
    body.push("\\section*{Artifact value}", renderStableLedgerLiteralBlock(artifactJson));
  } else {
    const context: LedgerRenderContext = {
      ids: createLedgerIdentifierContext(artifact),
      previews,
      sourceFormulaPreviews: options?.sourceFormulaPreviews,
      transcriptions: [],
      recordedSourceAssessment: isRecordedSourceAssessment(artifact),
    };
    body.push(...renderLedgerOverview(artifact));
    if (context.sourceFormulaPreviews) body.push("\\textit{Preview-only source-local aliases are lexically expanded from the bound original source where unambiguous. Source TeX is never executed; unsupported expressions remain literal. These views do not correct source formulas or establish scientific validity.}\\par");
    body.push("\\section*{Equations}");
    const equations = asArray(artifact.equations);
    if (!Array.isArray(artifact.equations) && artifact.equations !== undefined) {
      body.push(`${stableValue(artifact.equations)}\\par`);
    } else if (!equations.length) {
      body.push("\\textit{None recorded.}\\par");
    }
    equations.forEach((equation, index) => body.push(...renderLedgerEquation(equation, index, context)));
    const baselineKey = consumedAliasKey(artifact, BASELINE_ROOT_ALIASES);
    const baselineReproducibility = baselineKey === undefined ? undefined : artifact[baselineKey];
    body.push(
      ...renderLedgerInlineMath(artifact.inlineMathEntries, context),
      ...renderLedgerParameters(artifact.parametersAndQuantities, context),
      ...renderLedgerStatements(artifact.statementsAndConstraints, context),
      ...renderLedgerReportedTables(artifact.reportedTables, context),
      ...renderLedgerProvenance(artifact.calibrationAndInferenceProvenance, context),
      ...renderLedgerBaselineReproducibility(baselineReproducibility),
      ...renderLedgerSourceConsistencyFindings(artifact.sourceConsistencyFindings, context),
      ...renderCompactStringList("Downstream use rules", artifact.downstreamUseRules),
      ...renderLedgerExtensionAppendix(artifact),
      ...renderLedgerIdentifierMap(context),
      ...renderLedgerTranscriptionAppendix(context),
    );
  }

  const previewSentence = previews === "off"
    ? "Formula previews are disabled in this copy;"
    : "Formula previews execute only a strict local math-command allow-list;";
  return [
    ...sourceAuthorityDocumentPreamble(),
    "\\section*{Source Formula Ledger}",
    `\\textit{${sourceAuthorityPresentationNotice(artifact)} ${previewSentence} every sourceExactTex value is also printed literally in the appendix of source-exact transcriptions.}\\par`,
    "\\hrule",
    "\\vspace{0.8em}",
    ...body,
    "\\end{document}",
    "",
  ].join("\n");
}

/**
 * Render accepted source-authority JSON as a complete, deterministic LaTeX
 * document through the generic literal field tree (JSON keys become headings,
 * every value is printed literally). The reader views delegate unknown fields
 * here; a non-object artifact is rendered entirely through it.
 */
export function renderSourceAuthorityJsonAsLatex(
  artifactJson: unknown,
  kind: SourceAuthorityArtifactKind,
  _options?: SourceAuthorityRenderOptions,
): string {
  void _options; // Retain the public renderer signature; literal rendering has no preview options.
  const title = SOURCE_AUTHORITY_TITLES[kind];
  const state: RenderState = { activeObjects: new WeakSet<object>() };
  const body: string[] = [];

  if (artifactJson && typeof artifactJson === "object" && !Array.isArray(artifactJson)) {
    const record = artifactJson as Record<string, unknown>;
    let keys: string[];
    try {
      keys = sortedObjectKeys(record, rootFieldOrder(kind));
    } catch (error) {
      keys = [];
      body.push(renderLiteralBlock(
        `[root object could not be enumerated: ${error instanceof Error ? error.message : String(error)}]`,
      ));
    }
    if (!keys.length && !body.length) {
      body.push("\\textit{[empty artifact object]}\\par");
    }
    for (const key of keys) {
      body.push(...renderGenericField(record[key], key, 0, state));
    }
  } else {
    body.push(
      renderHeading("Artifact value", 0),
      renderLiteralBlock(artifactJson),
    );
  }

  return [
    ...sourceAuthorityDocumentPreamble(),
    `\\section*{${escapeSourceAuthorityLatexText(title)}}`,
    `\\textit{${sourceAuthorityPresentationNotice(artifactJson)} All values below are rendered literally and are never executed as LaTeX.}\\par`,
    "\\hrule",
    "\\vspace{0.8em}",
    ...body,
    "\\end{document}",
    "",
  ].join("\n");
}

export function renderSourceDigestJsonAsLatex(
  artifactJson: unknown,
  options?: SourceAuthorityRenderOptions,
): string {
  return renderSourceDigestDocument(artifactJson, options);
}

export function renderSourceFormulaLedgerJsonAsLatex(
  artifactJson: unknown,
  options?: SourceAuthorityRenderOptions,
): string {
  return renderSourceFormulaLedgerDocument(artifactJson, options);
}

interface ResearchPresentationField { value: unknown; label: string; depth: number; literalOnly?: boolean }

/** Typography for a closed ASCII script vocabulary, not an algebra or prose parser.
 * Preserve each base and script exactly. Never translate mu/Delta, infer a fraction,
 * split an exponent, or treat code, paths, JSON and unknown macros as mathematics.
 * This is used by generic research reports only; Source/manuscript recipes are unchanged. */
function renderResearchBareScripts(value: unknown): string {
  const text = String(value ?? "");
  if (/[`"\\]/.test(text) || ["[", "{"].some(opening => text.trimStart().startsWith(opening))) return readerText(text);
  // Linear indexing avoids rescanning the full preceding text or the same long
  // whitespace-free token for every script. At most two bounded script operands
  // are inspected by the sticky matcher; complete input is never truncated.
  const nextWhitespace = new Uint32Array(text.length + 1), forbiddenPrefix = new Uint32Array(text.length + 1);
  nextWhitespace[text.length] = text.length;
  for (let at = text.length - 1; at >= 0; at--) nextWhitespace[at] = /\s/.test(text[at]) ? at : nextWhitespace[at + 1];
  for (let at = 0; at < text.length; at++) forbiddenPrefix[at + 1] = forbiddenPrefix[at] + (/[\\/:`"]/.test(text[at]) ? 1 : 0);
  const candidate = /(GeV|MeV|keV|TeV|eV|Hz|GHz|MHz|kHz|fm|cm|mm|[A-Za-z])((?:[_^](?:\{[^{}\n]{1,80}\}|[A-Za-z0-9])){1,2})/y;
  const parts: string[] = [];
  let start = 0, tokenStart = 0;
  for (let at = 0; at < text.length; at++) {
    if (/\s/.test(text[at])) { tokenStart = at + 1; continue; }
    if (at && /[A-Za-z0-9_\\/.:"'`$^]/.test(text[at - 1])) continue;
    candidate.lastIndex = at;
    const match = candidate.exec(text);
    if (!match) continue;
    const [raw, base, scripts] = match, end = at + raw.length;
    if (/[A-Za-z0-9_\\/:$^{}]/.test(text[end] ?? "") || text[end] === "." && /[A-Za-z0-9]/.test(text[end + 1] ?? "")) continue;
    // A whitespace-delimited token containing a URL/path delimiter stays literal,
    // even if a short symbol occurs at its end. Plain ratios are not guessed either.
    if (forbiddenPrefix[nextWhitespace[end]] !== forbiddenPrefix[tokenStart]) continue;
    const rows = [...scripts.matchAll(/([_^])(\{[^{}\n]{1,80}\}|[A-Za-z0-9])/g)];
    if (new Set(rows.map(row => row[1])).size !== rows.length) continue;
    const safe = rows.every(([, , script]) => {
      const body = script.startsWith("{") ? script.slice(1, -1) : script;
      if (!/^[A-Za-z0-9+\-*/()., ]+$/.test(body) || /[A-Za-z]{2,}/.test(body)) return false;
      let depth = 0;
      for (const char of body) { if (char === "(") depth++; else if (char === ")" && --depth < 0) return false; }
      return depth === 0;
    });
    if (!safe) continue;
    const preview = buildSafeInlineMathPreview(`${base.length > 1 ? `\\mathrm{${base}}` : base}${scripts}`);
    if (!preview) continue;
    parts.push(readerText(text.slice(start, at)), renderInlineMathPreview(preview, !/^[,.;:!?)\]}'"]$/.test(text[end] ?? "")));
    for (let skipped = at; skipped < end; skipped++) if (/\s/.test(text[skipped])) tokenStart = skipped + 1;
    at = end - 1; start = end;
  }
  if (!parts.length) return readerText(text);
  parts.push(readerText(text.slice(start)));
  return parts.join("");
}

function researchLiteralField(label: string): boolean {
  return /(?:^id$|Ids?$|Refs?$|Sha256$|Hash$|^(?:schemaVersion|version|status|accessLevel|evidenceScope|locator|path|fileName|url|sourceIdentity|rawJson|rawResponse|mergedResponseJson)$)/i.test(label);
}

/** Only the exact known engine-native audit shape gets a reader appendix.
 * Unknown objects/fields and a mismatched raw hash remain in the full generic view. */
function recognizedIdeaAudit(value: unknown): Record<string, unknown> | undefined {
  if (!value || typeof value !== "object" || Array.isArray(value)) return undefined;
  const row = value as Record<string, unknown>, keys = ["schemaVersion", "policy", "directorySha256", "rawResponse", "rawResponseSha256", "mergedResponseJson", "quarantinedRows", "boundary"];
  if (Object.keys(row).length !== keys.length || keys.some(key => !Object.hasOwn(row, key))
    || row.schemaVersion !== "v4-idea-assessment-v1" || !isDeepStrictEqual(row.policy, IDEA_ASSESSMENT_BINDING)
    || typeof row.rawResponse !== "string" || typeof row.mergedResponseJson !== "string"
    || !/^[a-f0-9]{64}$/.test(String(row.directorySha256)) || row.rawResponseSha256 !== createHash("sha256").update(row.rawResponse).digest("hex")
    || row.boundary !== "mechanical authoring/copy binding only; scientific acceptance and publication candidacy are not inferred"
    || !Array.isArray(row.quarantinedRows) || row.quarantinedRows.some(item => !item || typeof item !== "object" || Array.isArray(item)
      || Object.keys(item).sort().join() !== "path,rawJson,reason" || !["path", "rawJson", "reason"].every(key => typeof item[key] === "string"))) return undefined;
  try {
    const merged = JSON.parse(row.mergedResponseJson);
    if (!merged || typeof merged !== "object" || Array.isArray(merged) || !["advance", "retry_current", "close_evidence_insufficient", "close_invalid_premise"].includes(merged.action)
      || merged.read !== "all" && !(Array.isArray(merged.read) && merged.read.length > 0 && merged.read.every((item: unknown) => typeof item === "string" && !!item.trim()))
      || typeof merged.reason !== "string" || !merged.reason.trim()) return undefined;
    for (const item of row.quarantinedRows) JSON.parse(item.rawJson);
    return row;
  } catch { return undefined; }
}

function renderIdeaAuditAppendix(audit: Record<string, unknown>, previews: SourceFormulaPreviewMode): string[] {
  const merged = JSON.parse(String(audit.mergedResponseJson)) as Record<string, unknown>;
  const provenance = { schemaVersion: audit.schemaVersion, policy: audit.policy, directorySha256: audit.directorySha256,
    rawResponseSha256: audit.rawResponseSha256, rawResponseUtf8Bytes: Buffer.byteLength(String(audit.rawResponse)),
    mergedResponseSha256: createHash("sha256").update(String(audit.mergedResponseJson)).digest("hex"),
    mergedResponseUtf8Bytes: Buffer.byteLength(String(audit.mergedResponseJson)), boundary: audit.boundary };
  const result = ["\\clearpage", "\\section*{Authoring audit appendix}",
    "\\textit{The scientific fields above are the accepted record. The native author's raw response and merged JSON repeat those fields and are not printed again here. Their complete exact strings remain under ideaAssessment.rawResponse and ideaAssessment.mergedResponseJson in accepted.json and the lossless text download. This layout does not change scientific authority.}\\par"];
  result.push(...renderResearchFields([{ value: provenance, label: "Provenance", depth: 1, literalOnly: true }], previews));
  for (const key of ["action", "read", "reason", "evidence", "issues", "blockingIssues", "boundaryComplete"])
    if (Object.hasOwn(merged, key)) result.push(...renderResearchFields([{ value: merged[key], label: `Author ${key}`, depth: 1 }], previews));
  result.push(...renderResearchFields([{ value: audit.quarantinedRows, label: "Quarantined fields (complete, not accepted science)", depth: 1, literalOnly: true }], previews));
  return result;
}

function renderResearchFields(fields: ResearchPresentationField[], previews: SourceFormulaPreviewMode): string[] {
  const body: string[] = [];
  const stack = [...fields].reverse();
  while (stack.length) {
    const current = stack.pop()!;
    body.push(renderHeading(current.label, current.depth));
    if (typeof current.value === "string") {
      body.push(`${current.literalOnly || researchLiteralField(current.label) ? readerText(current.value)
        : renderExplicitReaderMath(current.value, readerText, previews, renderResearchBareScripts)}\\par`);
    } else if (current.value === null || typeof current.value !== "object") {
      body.push(renderLiteralBlock(current.value));
    } else if (current.depth >= MAX_RENDER_DEPTH) {
      body.push("\\textit{Complete nested JSON value (literal presentation):}\\par");
      body.push(renderLiteralBlock(JSON.stringify(current.value, null, 2)));
    } else if (Array.isArray(current.value)) {
      if (!current.value.length) body.push("\\textit{[empty array]}\\par");
      for (let index = current.value.length - 1; index >= 0; index -= 1)
        stack.push({ value: current.value[index], label: `Item ${index + 1}`, depth: current.depth + 1,
          literalOnly: current.literalOnly || researchLiteralField(current.label) });
    } else {
      const record = current.value as Record<string, unknown>, keys = sortedObjectKeys(record);
      if (!keys.length) body.push("\\textit{[empty object]}\\par");
      for (const key of keys.reverse()) stack.push({ value: record[key], label: key, depth: current.depth + 1,
        literalOnly: current.literalOnly || researchLiteralField(current.label) });
    }
  }
  return body;
}

const LIMITED_REPORT_READER_SECTIONS = [
  ["originalRequest", "Original request"],
  ["actualTarget", "Actual research target"],
  ["completedWork", "Completed work"],
  ["unexecutedWork", "Work not executed"],
  ["evidenceAssessment", "Evidence assessment"],
  ["failuresAndUncertainty", "Failures and uncertainty"],
  ["nextSteps", "Next steps"],
] as const;

/** A display-only recognition of the exact, already materialized limited-report recipe.
 * No fuzzy text matching, scientific reassessment or authority mutation is permitted.
 * A future schema, extra field or any mismatch returns to the complete generic view.
 */
function renderLimitedFinalReportBody(value: unknown, previews: SourceFormulaPreviewMode): string[] | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const record = value as Record<string, unknown>;
  const keys = ["schemaVersion", "outcome", "sections", "evidenceIds", "unresolvedIssues", "nextActions",
    "publicationReady", "report", "deliveryMode", "scientificAcceptance"];
  const stringList = (input: unknown): input is string[] => Array.isArray(input)
    && input.every(item => typeof item === "string" && item.trim().length > 0) && new Set(input).size === input.length;
  if (Object.keys(record).length !== keys.length || keys.some(key => !Object.hasOwn(record, key))
    || record.schemaVersion !== "v4-limited-final-report-v1" || record.deliveryMode !== "api_authored_limited"
    || record.scientificAcceptance !== false || record.publicationReady !== false
    || typeof record.outcome !== "string" || !["evidence_insufficient", "invalid_premise", "technical_stop", "cancelled"].includes(record.outcome)
    || !stringList(record.evidenceIds) || !record.evidenceIds.length
    || !stringList(record.unresolvedIssues) || !record.unresolvedIssues.length || !stringList(record.nextActions)
    || !record.sections || typeof record.sections !== "object" || Array.isArray(record.sections)) return null;
  const sections = record.sections as Record<string, unknown>;
  if (Object.keys(sections).length !== LIMITED_REPORT_READER_SECTIONS.length
    || LIMITED_REPORT_READER_SECTIONS.some(([key]) => typeof sections[key] !== "string" || !(sections[key] as string).trim())) return null;
  const exactReport = ["FINAL REPORT — API-AUTHORED LIMITED DELIVERY", "Not a candidate-paper acceptance or independent review.",
    ...LIMITED_REPORT_READER_SECTIONS.map(([key]) => `${key}\n${sections[key]}`),
    "Bound unresolved issues", ...record.unresolvedIssues].join("\n\n");
  if (record.report !== exactReport) return null;

  const body = ["\\textit{API-authored limited delivery. Not a candidate-paper acceptance or independent review.}\\par",
    "\\textit{The accepted report string exactly repeats the seven sections and bound unresolved issues; this view prints that content once. Only whole paragraphs that are identical character for character are cross-referenced. The complete original fields remain in the accepted JSON and lossless text download.}\\par"];
  body.push(...renderResearchFields(LIMITED_REPORT_READER_SECTIONS.map(([key, label]) => ({ value: sections[key], label, depth: 0 })), previews));

  // Paragraph equality is deliberately exact: no trimming, normalization, substring
  // match or semantic similarity may hide an additional issue or next action.
  const paragraphs = new Map<string, string>();
  for (const [key, label] of LIMITED_REPORT_READER_SECTIONS) {
    for (const paragraph of (sections[key] as string).split(/\r?\n\r?\n/))
      if (!paragraphs.has(paragraph)) paragraphs.set(paragraph, label);
  }
  const list = (items: string[], label: string, itemLabel: string, matches: ReadonlyMap<string, string>, depth = 0) => {
    body.push(renderHeading(label, depth));
    if (!items.length) body.push("\\textit{[empty accepted array]}\\par");
    for (const [index, item] of items.entries()) {
      const alreadyShown = matches.get(item);
      body.push(...renderResearchFields([{ label: `${itemLabel} ${index + 1}`, depth: depth + 1,
        value: alreadyShown ? `Printed verbatim in the section: ${alreadyShown}.` : item }], previews));
    }
  };
  list(record.unresolvedIssues, "Bound unresolved issues", "Issue", paragraphs);
  body.push(renderHeading("Audit appendix", 0));
  body.push("\\textit{Original structured audit fields follow. They do not add scientific acceptance or publication authorization.}\\par");
  // A next action is redundant only when its complete text is already a paragraph
  // of nextSteps. Similar advice, qualifiers and extra actions remain in full.
  const nextStepParagraphs = new Map((sections.nextSteps as string).split(/\r?\n\r?\n/).map(paragraph => [paragraph, "Next steps"]));
  list(record.nextActions, "Recorded next actions", "Action", nextStepParagraphs, 1);
  body.push(...renderResearchFields([
    ["outcome", "Recorded outcome"], ["publicationReady", "Publication ready"],
    ["scientificAcceptance", "Scientific acceptance"], ["deliveryMode", "Delivery mode"],
    ["schemaVersion", "Accepted schema"], ["evidenceIds", "Evidence artifact identifiers"],
  ].map(([key, label]) => ({ value: record[key], label, depth: 1 })), previews));
  return body;
}

/** Complete research-stage presentation using the same closed prose/math grammar as Source.
 * This adds no authoring, rewrite, inferred equations, external TeX commands or compiler fallback.
 * Non-string values retain their JSON types; deep subtrees are printed in full, never omitted.
 * The two specialized Source renderers and their previously published bytes remain unchanged.
 */
/** Known archival fields may be indexed in a reader copy only after the native
 * shape and raw response binding match. Unknown shapes keep the full view. */
function recognizedSourceAuthoring(value: unknown): Record<string, unknown> | undefined {
  const row = asRecord(value), allowed = new Set(["raw", "responseSha256", "authored", "merged", "correction"]);
  if (!row || Object.keys(row).some(key => !allowed.has(key)) || typeof row.raw !== "string"
    || row.responseSha256 !== createHash("sha256").update(row.raw).digest("hex") || !asRecord(row.authored)) return;
  try { if (!isDeepStrictEqual(JSON.parse(row.raw), row.authored)) return; } catch { return; }
  return row;
}

function readerArchiveIndex(pointer: string, value: unknown): string[] {
  const bytes = typeof value === "string" ? value : completeAuditDisplayJson(value);
  return [`\\noindent\\textbf{${stableHeading(pointer)}}\\par`,
    `Exact record in accepted.json at ${stableCode(pointer)} and in the lossless text download. ` +
    `${Buffer.byteLength(bytes)} UTF-8 bytes; SHA-256 ${stableCode(createHash("sha256").update(bytes).digest("hex"))}.\\par`,
    `\\textit{${typeof value === "string" ? "Hash covers the exact decoded string." : "Hash covers JSON with recursively sorted object keys, compact separators and unchanged array order."}}\\par`];
}

function renderReaderUnknowns(record: Record<string, unknown>, known: ReadonlySet<string>, label = "Additional accepted fields"): string[] {
  const keys = Object.keys(record).filter(key => !known.has(key)).sort();
  if (!keys.length) return [];
  return [`\\section*{${readerText(label)}}`, ...keys.flatMap(key =>
    [`\\subsection*{${stableHeading(key)}}`, renderStableLedgerLiteralBlock(completeAuditDisplayJson(record[key]))])];
}

function sourceAuthorRemainder(authored: Record<string, unknown>, artifact: Record<string, unknown>): Record<string, unknown> {
  const remainder: Record<string, unknown> = {}, fields: Record<string, string> = {
    summary: "conciseSummary", questions: "mainQuestions", claims: "sourceClaims", limitations: "limitationsAndUnknowns" };
  for (const [key, value] of Object.entries(authored)) {
    if (fields[key] && isDeepStrictEqual(value, artifact[fields[key]])) continue;
    if (key === "read") continue; // Exact declaration is indexed with the authored record.
    if (key === "annotations" && Array.isArray(value)) {
      const unmatched = value.filter(item => {
        const row = asRecord(item); if (!row || Object.keys(row).some(name => !["ref", "role", "assessment", "missing"].includes(name))) return true;
        return ![...asArray(artifact.equations), ...asArray(artifact.inlineMathEntries)].some(entry => {
          const shown = asRecord(entry);
          return shown?.annotationRef === row.ref && isDeepStrictEqual(shown?.role, row.role)
            && isDeepStrictEqual(shown?.executableStatus, row.assessment) && isDeepStrictEqual(shown?.missingItems, row.missing);
        });
      });
      if (unmatched.length) remainder[key] = unmatched;
      continue;
    }
    if (key === "notes" && Array.isArray(value)) {
      const unmatched = value.filter(item => {
        const row = asRecord(item);
        return !row || Object.keys(row).some(name => !["ref", "text"].includes(name))
          || !asArray(artifact.statementsAndConstraints).some(entry => asRecord(entry)?.noteRef === row.ref && isDeepStrictEqual(asRecord(entry)?.statement, row.text));
      });
      if (unmatched.length) remainder[key] = unmatched;
      continue;
    }
    remainder[key] = value;
  }
  return remainder;
}

function sourceReceiptReader(value: unknown): string[] {
  const receipt = asRecord(value);
  if (!receipt || receipt.schemaVersion !== "v4-manual-source-receipt-v1")
    return renderResearchFields([{ value, label: "Source receipt", depth: 0, literalOnly: true }], "off");
  const lines = ["\\section*{Source material}", ...renderGlanceTable([
    ["Representation", stableCellText(receipt.representation ?? "not recorded")],
    ["Main source file", stableCellText(receipt.mainSourcePath ?? "not recorded")],
    ["Primary text files", stableCellText(asArray(receipt.sourceTextFileNames).join(", "))],
    ["Visual inspection", stableCellText(receipt.visualInspectionPerformed === false ? "not performed" : receipt.visualInspectionPerformed)],
  ]), ...renderCompactStringList("Source access limitations", receipt.limitations)];
  if (Array.isArray(receipt.inventoryOnlyNotRead) && receipt.inventoryOnlyNotRead.length)
    lines.push(...renderCompactStringList("Supporting files inventoried but not read", receipt.inventoryOnlyNotRead.map(item => asRecord(item)?.fileName ?? item)));
  // This is an archive projection, never a replacement for source identity or
  // acquisition evidence. Unknown receipt/file/extraction fields stay visible.
  const known = new Set(["schemaVersion", "sourceScopeSha256", "inputArtifactId", "inputArtifactSha256", "mainSourcePath", "representation",
    "externalFetchPerformed", "visualInspectionPerformed", "externalFetchScope", "supportingFilePolicy", "sourceTextFileNames", "inventoryOnlyNotRead", "files", "chunks", "limitations"]);
  lines.push(...renderReaderUnknowns(receipt, known, "Additional source receipt fields"));
  for (const [index, item] of asArray(receipt.files).entries()) {
    const file = asRecord(item); if (!file) { lines.push(renderStableLedgerLiteralBlock(item)); continue; }
    lines.push(...renderReaderUnknowns(file, new Set(["fileName", "mediaType", "role", "rawSha256", "rawBytes", "textSha256", "textBytes", "extraction", "claimedIdentity", "provenance"]), `Additional source file ${index + 1} fields`));
    for (const key of ["extraction", "claimedIdentity", "provenance"]) {
      const nested = asRecord(file[key]);
      const fields = key === "extraction" ? ["schemaVersion", "representation", "extractorVersion", "sourceRawSha256", "status", "visualInspectionPerformed", "equationFidelity", "pageCount", "pages", "offsetUnit", "limitations"]
        : key === "claimedIdentity" ? ["arxivId", "version", "doi", "title"] : ["origin", "sourceUrl", "retrievedAt"];
      if (nested) lines.push(...renderReaderUnknowns(nested, new Set(fields), `Additional source file ${index + 1} ${key} fields`));
    }
  }
  lines.push(...readerArchiveIndex("/sourceReceipt", receipt));
  return lines;
}

function renderNativeSourceReader(artifact: Record<string, unknown>, title: string, options?: SourceAuthorityRenderOptions): string {
  const previews = options?.formulaPreviews ?? "whitelist", coverage = asRecord(artifact.coverage) ?? {};
  const context: LedgerRenderContext = { ids: createLedgerIdentifierContext(artifact), previews, sourceFormulaPreviews: options?.sourceFormulaPreviews,
    transcriptions: [], recordedSourceAssessment: true };
  const body = ["\\section*{Summary}", ...renderDigestParagraph(artifact.conciseSummary, previews),
    ...renderGlanceTable([["Record status", stableCellText(artifact.status)], ["Source catalogue", stableCellText(coverage.inventoryStatus ?? "not recorded")],
      ["Scientific assessment", stableCellText(coverage.scientificAssessmentStatus ?? "not recorded")],
      ["Display formulas", String(asArray(artifact.equations).length)], ["Inline source entries (archived)", String(asArray(artifact.inlineMathEntries).length)],
      ["Display formulas assessed", String(asArray(artifact.equations).filter(item => asRecord(item)?.assessmentStatus === "assessed").length)],
      ["Inline source entries assessed", String(asArray(artifact.inlineMathEntries).filter(item => asRecord(item)?.assessmentStatus === "assessed").length)],
      ["Assessed source entries", stableCellText(coverage.assessedFormulaCount ?? "not recorded")],
      ["Unassessed source entries", stableCellText(coverage.unassessedFormulaCount ?? "not recorded")]]),
    "\\textit{Catalogue coverage and author assessment are separate. No independent scientific review or formula verification is implied.}\\par",
    "\\section*{Reading coverage}", ...renderCompactStringList("Author-declared read source chunks", coverage.readChunkIds),
    ...renderCompactStringList("Author-declared read materials", coverage.readArtifactIds),
    `Reading declaration: ${stableCode(coverage.readDeclaration ?? "not recorded")}\\par`,
    ...renderReaderUnknowns(coverage, new Set(["inventoryStatus", "scientificAssessmentStatus", "readDeclaration", "readArtifactIds", "readChunkIds", "formulaCount", "inlineCount", "assessedFormulaCount", "unassessedFormulaCount", "quarantinedCount"]), "Additional coverage fields"),
    "\\section*{Research questions}", ...renderDigestList(artifact.mainQuestions, "enumerate", false, previews),
    "\\section*{Claims made by the source}", ...renderDigestList(artifact.sourceClaims, "enumerate", false, previews),
    "\\section*{Limitations and unknowns}", ...renderDigestList(artifact.limitationsAndUnknowns, "itemize", false, previews),
    ...sourceReceiptReader(artifact.sourceReceipt)];
  if (title === "Source Digest") body.push(...renderLedgerStatements(artifact.statementsAndConstraints, context));
  body.push("\\section*{Source formula catalogue}");
  asArray(artifact.equations).forEach((entry, index) => body.push(...renderLedgerEquation(entry, index, context)));
  if (title !== "Source Digest") body.push(...renderLedgerStatements(artifact.statementsAndConstraints, context));
  body.push("\\section*{Inline source inventory}",
    `The ${asArray(artifact.inlineMathEntries).length} exact inline occurrences are retained in the full record, including repeated symbols and their separate assessments. This reader copy does not expand each fragment into a separate formula panel.\\par`,
    ...readerArchiveIndex("/inlineMathEntries", artifact.inlineMathEntries ?? []));
  for (const [index, raw] of asArray(artifact.inlineMathEntries).entries()) {
    const entry = asRecord(raw);
    if (!entry) { body.push(renderStableLedgerLiteralBlock(raw)); continue; }
    body.push(...renderReaderUnknowns(entry, new Set([...INLINE_KNOWN_FIELDS, ...INLINE_DELIMITER_ALIASES,
      "assessmentStatus", "scientificReview", "annotationRef", "templateId", "contextBefore", "contextAfter"]), `Additional inline record ${index + 1} fields`));
  }
  body.push(...renderCompactStringList("Components not assessed", artifact.unassessedComponents),
    "\\textit{No separate structured parameter/provenance table is established by this native Source record. This does not mean the source paper contains no parameters.}\\par",
    ...renderCompactStringList("Downstream use rules", artifact.downstreamUseRules), "\\section*{Record index}",
    "The complete accepted JSON and lossless text retain all source-exact TeX and author responses. Mathematical previews above are presentation-only.\\par",
    ...readerArchiveIndex("/equations", artifact.equations ?? []));
  const audit = recognizedSourceAuthoring(artifact.sourceAuthoring)!;
  for (const key of ["raw", "authored"]) body.push(...readerArchiveIndex(`/sourceAuthoring/${key}`, audit[key]));
  const authored = asRecord(audit.authored)!;
  const authoredRemainder = sourceAuthorRemainder(authored, artifact);
  if (Object.keys(authoredRemainder).length) body.push(...renderResearchFields([{ value: authoredRemainder,
    label: "Additional or unmatched authored fields", depth: 0, literalOnly: true }], "off"));
  for (const key of ["merged", "correction"]) if (audit[key] !== undefined && audit[key] !== null) {
    if (key === "merged" && isDeepStrictEqual(audit[key], audit.authored)) body.push(...readerArchiveIndex("/sourceAuthoring/merged", audit[key]));
    else body.push(...renderResearchFields([{ value: audit[key], label: `Source authoring ${key}`, depth: 0, literalOnly: true }], "off"));
  }
  if (asArray(artifact.quarantinedAssessments).length)
    body.push(...renderResearchFields([{ value: artifact.quarantinedAssessments, label: "Quarantined assessments (not accepted science)", depth: 0, literalOnly: true }], "off"));
  body.push(...renderReaderUnknowns(artifact, new Set(["schemaVersion", "status", "scope", "sourceAssessmentPolicy", "sourceReceipt", "conciseSummary", "mainQuestions", "sourceClaims", "limitationsAndUnknowns", "equations", "inlineMathEntries", "statementsAndConstraints", "sourceAuthoring", "quarantinedAssessments", "coverage", "unassessedComponents", "downstreamUseRules", "nextStage"])),
    ...readerArchiveIndex("/sourceAssessmentPolicy", artifact.sourceAssessmentPolicy ?? null),
    `Scope: ${stableCode(artifact.scope ?? "not recorded")}\\par`, `Next stage: ${stableCode(artifact.nextStage ?? "not recorded")}\\par`);
  return [...sourceAuthorityDocumentPreamble(), `\\section*{${readerText(title)}}`, `\\textit{${sourceAuthorityPresentationNotice(artifact)}}\\par`, ...body, "\\end{document}", ""].join("\n");
}

function renderIntakeReader(value: unknown): string[] | null {
  const record = asRecord(value);
  if (record?.schemaVersion !== "v4-manual-source-intake-v1") return null;
  const receipt = asRecord(record.sourceReceipt), retrieval = asRecord(record.retrievalReceipt);
  if (!receipt || receipt.schemaVersion !== "v4-manual-source-receipt-v1") return null;
  const body = ["\\section*{Intake overview}", "Source files are registered for reading. Intake is an administrative step, not a scientific assessment.\\par",
    ...renderGlanceTable([["Scientific interpretation", stableCellText(record.scientificInterpretation ?? "not recorded")],
      ["Provider calls at intake", stableCellText(record.providerCalls ?? "not recorded")],
      ["Source files", String(asArray(receipt.files).length)], ["Prepared source chunks", String(asArray(receipt.chunks).length)]]), ...sourceReceiptReader(receipt)];
  if (retrieval?.schemaVersion === "autophysicist-v4-retrieval-receipt-v1") {
    body.push("\\section*{Retrieval at intake}", `Mode: ${stableCode(retrieval.mode)}\\par`, ...renderCompactStringList("Retrieval limitations", retrieval.limitations),
      ...readerArchiveIndex("/retrievalReceipt", retrieval), ...renderReaderUnknowns(retrieval,
        new Set(["schemaVersion", "mode", "sourceScopeSha256", "provenance", "liveRetrievalPerformed", "queries", "candidates", "fullTextAccesses", "limitations"]), "Additional retrieval fields"));
  } else if (record.retrievalReceipt !== undefined) body.push(...renderResearchFields([{ value: record.retrievalReceipt, label: "Retrieval receipt", depth: 0 }], "off"));
  body.push(...renderReaderUnknowns(record, new Set(["schemaVersion", "sourceReceipt", "retrievalReceipt", "providerCalls", "scientificInterpretation"])));
  return body;
}

function renderLiteratureReader(value: unknown, options?: SourceAuthorityRenderOptions): string[] | null {
  const record = asRecord(value), audit = asRecord(record?.literatureAssessment);
  if (!record || audit?.schemaVersion !== "v4-literature-assessment-v1" || typeof audit.rawResponse !== "string"
    || audit.rawResponseSha256 !== createHash("sha256").update(audit.rawResponse).digest("hex") || typeof audit.mergedResponseJson !== "string") return null;
  try { if (!asRecord(JSON.parse(audit.rawResponse)) || !asRecord(JSON.parse(audit.mergedResponseJson))) return null; } catch { return null; }
  const previews = options?.formulaPreviews ?? "whitelist";
  const body = ["\\section*{Summary}", ...renderDigestParagraph(record.summary, previews),
    ...renderGlanceTable([["Evidence scope", stableCellText(record.evidenceScope)], ["Reading declaration", stableCellText(audit.readDeclaration ?? "not recorded")],
      ["Assessed references", String(asArray(record.references).length)], ["Unassessed supplied references", String(asArray(audit.unassessedDocumentRefs).length)]]),
    "\\section*{References and assessments}"];
  for (const [index, value] of asArray(record.references).entries()) {
    const ref = asRecord(value); if (!ref) { body.push(renderStableLedgerLiteralBlock(value)); continue; }
    const id = String(ref.evidenceArtifactId ?? ""), metadata = options?.literatureReferences?.get(id);
    body.push(`\\subsection*{${index + 1}. ${readerText(metadata?.title || "Bibliographic title not available in bound evidence")}}`,
      `Authors: ${readerText(metadata?.authors?.join(", ") || "not recorded")}\\par`, `Year: ${readerText(metadata?.year ?? "not recorded")}\\par`,
      `Access level: ${readerText(ref.accessLevel ?? "not recorded")}\\par`);
    if (metadata?.url) {
      let target: string | undefined;
      try {
        const url = new URL(metadata.url);
        if (["http:", "https:"].includes(url.protocol) && !url.username && !url.password
          && !metadata.url.includes("\\") && !Array.from(metadata.url).some(character => character.charCodeAt(0) <= 0x20))
          target = url.href.replace(/[{}^]/g, character => `%${character.charCodeAt(0).toString(16).toUpperCase()}`)
            .replace(/[%#$&_]/g, character => `\\${character}`);
      } catch { /* An unsafe or malformed address stays inert text. */ }
      body.push(`Source: ${target ? `\\href{${target}}{${readerText(metadata.url)}}` : readerText(metadata.url)}\\par`);
    }
    if (metadata?.issue) body.push(`Bibliographic limitation: ${readerText(metadata.issue)}\\par`);
    for (const [key, label] of [["findings", "Findings"], ["topicRelevance", "Relevance"], ["limitations", "Limitations"]])
      if (ref[key] !== undefined) body.push(...renderResearchFields([{ value: ref[key], label, depth: 2 }], previews));
    body.push(`Evidence: ${stableCode(id)}; locator: ${stableCode(ref.locator ?? "not recorded")}\\par`,
      ...renderReaderUnknowns(ref, new Set(["evidenceArtifactId", "locator", "accessLevel", "findings", "topicRelevance", "limitations"]), "Additional reference fields"));
  }
  for (const [key, label] of [["searchRecords", "Search coverage"], ["unresolvedIssues", "Unresolved issues"], ["limitationsAndUnknowns", "Limitations"], ["downstreamUseRules", "Downstream use rules"]])
    if (record[key] !== undefined) body.push(...renderResearchFields([{ value: record[key], label, depth: 0 }], previews));
  body.push("\\section*{Authoring record index}", ...readerArchiveIndex("/literatureAssessment/rawResponse", audit.rawResponse),
    ...readerArchiveIndex("/literatureAssessment/mergedResponseJson", audit.mergedResponseJson));
  // Index only fields whose complete scientific values are already visible.
  // Unknown slots, unmatched rows and mismatched summaries remain fully printed.
  const originals = [JSON.parse(audit.rawResponse) as Record<string, unknown>, JSON.parse(audit.mergedResponseJson) as Record<string, unknown>];
  for (const [index, original] of originals.entries()) {
    if (index && isDeepStrictEqual(original, originals[0])) continue;
    const remainder: Record<string, unknown> = {};
    for (const [key, field] of Object.entries(original)) {
      if (key === "summary" && isDeepStrictEqual(field, record.summary)) continue;
      if (key === "read") { body.push(...readerArchiveIndex(`/literatureAssessment/${index ? "mergedResponseJson" : "rawResponse"}/read (decoded)`, field)); continue; }
      if ((key === "gaps" || key === "limitations") && (typeof field === "string" || Array.isArray(field))) {
        const values = typeof field === "string" ? [field] : field;
        const visible = asArray(key === "gaps" ? record.unresolvedIssues : record.limitationsAndUnknowns);
        if (values.every(item => typeof item === "string" && visible.includes(item))) continue;
      }
      if (key === "references" && Array.isArray(field)) {
        const unmatched = field.filter(item => {
          const row = asRecord(item); if (!row || Object.keys(row).some(name => !["ref", "findings", "relevance", "limitations"].includes(name))) return true;
          // Exact paragraph equality only: no similarity, trimming or rewritten
          // conclusion can justify omitting an authored scientific difference.
          return !asArray(record.references).some(candidate => {
            const shown = asRecord(candidate);
            return shown && isDeepStrictEqual(row.findings, shown.findings)
              && (row.relevance === undefined || isDeepStrictEqual(row.relevance, shown.topicRelevance))
              && (row.limitations === undefined || isDeepStrictEqual(row.limitations, shown.limitations));
          });
        });
        if (unmatched.length) remainder[key] = unmatched;
        continue;
      }
      if (key === "searchNotes" && Array.isArray(field)) {
        const unmatched = field.filter(item => {
          const row = asRecord(item);
          return !row || Object.keys(row).some(name => !["ref", "interpretation"].includes(name))
            || !asArray(record.searchRecords).some(candidate => isDeepStrictEqual(asRecord(candidate)?.interpretation, row.interpretation));
        });
        if (unmatched.length) remainder[key] = unmatched;
        continue;
      }
      remainder[key] = field;
    }
    if (Object.keys(remainder).length) body.push(...renderResearchFields([{ value: remainder,
      label: `Additional or unmatched authored fields (${index ? "merged" : "raw"} response)`, depth: 1, literalOnly: true }], "off"));
  }
  const auditFields = Object.keys(audit).filter(key => !["rawResponse", "mergedResponseJson"].includes(key));
  body.push(...renderResearchFields(auditFields.map(key => ({ value: audit[key], label: key, depth: 1, literalOnly: true })), previews),
    ...renderReaderUnknowns(record, new Set(["summary", "evidenceScope", "references", "searchRecords", "unresolvedIssues", "limitationsAndUnknowns", "downstreamUseRules", "literatureAssessment"])));
  return body;
}

export function renderResearchArtifactJsonAsLatex(
  artifactJson: unknown,
  title: string,
  options?: SourceAuthorityRenderOptions,
): string {
  const serialized = JSON.stringify(artifactJson);
  if (serialized === undefined) throw new TypeError("Research presentation requires a complete JSON value.");
  const value: unknown = JSON.parse(serialized);
  const previews = options?.formulaPreviews ?? "whitelist";
  const ideaRecord = value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : undefined;
  const synthesis = options?.synthesisContext;
  if (synthesis && !synthesisReaderContextMatchesArtifact(value, synthesis)) throw new TypeError("Synthesis reader requires its exact bound scientific content and adverse response.");
  const ideaAudit = ideaRecord && options?.ideaContext ? recognizedIdeaAudit(ideaRecord.ideaAssessment) : undefined;
  const ideaBody = ideaRecord && ideaAudit && options?.ideaContext
    ? renderIdeaReaderBody(ideaRecord, ideaAudit, options.ideaContext, { literal: readerText,
      prose: value => renderExplicitReaderMath(value, readerProseText, previews) }) : null;
  const dataBody = ideaRecord && options?.dataContext && dataReaderContextMatchesArtifact(ideaRecord, options.dataContext)
    ? renderDataReaderBody(ideaRecord, options.dataContext, { literal: readerText,
      prose: value => renderExplicitReaderMath(value, readerProseText, previews) }) : null;
  let body = dataBody ?? ideaBody ?? renderLimitedFinalReportBody(value, previews) ?? renderIntakeReader(value) ?? renderLiteratureReader(value, options);
  if (!body) {
    if (value !== null && typeof value === "object" && !Array.isArray(value)) {
      const record = value as Record<string, unknown>;
      const audit = recognizedIdeaAudit(record.ideaAssessment);
      const keys = sortedObjectKeys(record, ["title", "summary", "status", "question", "synthesisQuestion", "target", "selectedCandidateIds", "integrationRationale", "contributionRoles",
        "abstract", "sections", "report", "limitations", "risks", "unresolvedIssues"]).filter(key => !audit || key !== "ideaAssessment");
      body = keys.length ? renderResearchFields(keys.map(key => ({ value: record[key], label: key, depth: 0 })), previews)
        : ["\\textit{[empty artifact object]}\\par"];
      if (audit) body.push(...renderIdeaAuditAppendix(audit, previews));
    } else body = renderResearchFields([{ value, label: "Artifact value", depth: 0 }], previews);
  }
  if (synthesis) {
    // Every original scientific field stays in the ordinary structured reader.
    // The distinct decision envelope is retained after it, with no rewritten
    // science or literal full-response duplicate that would obscure formulas.
    const response = synthesisPresentationAuthorResponse(synthesis)!;
    body.unshift("\\noindent\\textbf{Evidence insufficient. Stage not scientifically accepted.}\\par",
      `${readerText(synthesis.warning)}\\par\\medskip`);
    body.push(...renderResearchFields([{ label: "Original recorded author decision", value: Object.fromEntries(Object.entries(response).filter(([key]) => key !== "artifacts")), depth: 0 }], previews),
      ...renderResearchFields([{ label: "Display provenance (not scientific acceptance)", value: {
        artifactId: synthesis.artifactId, authoritySha256: synthesis.authoritySha256, attemptId: synthesis.attemptId,
        rawResponseSha256: synthesis.rawResponseSha256, preparedInputSha256: synthesis.preparedInputSha256,
        diagnosticArtifactId: synthesis.adverseDecision.diagnosticArtifactId, diagnosticSha256: synthesis.adverseDecision.diagnosticSha256,
        diagnosticMetadata: synthesis.diagnosticMetadata,
      }, depth: 0, literalOnly: true }], "off"));
  }
  return [
    ...sourceAuthorityDocumentPreamble().map(line => line === "\\begin{document}" && body.some(line => line.includes("\\href{"))
      ? "\\usepackage[hidelinks]{hyperref}\n\\begin{document}" : line),
    `\\section*{${escapeSourceAuthorityLatexText(title)}}`,
    synthesis ? "\\textit{Recorded adverse research fields, reproduced for reading. This is not a scientifically accepted stage or a manuscript candidate. Explicitly delimited mathematics uses the closed allow-list; unsupported notation remains literal. Original JSON and lossless text retain every exact scientific value.}\\par"
      : ideaBody || dataBody ? "\\textit{Accepted research record, reorganized for reading. Explicitly delimited mathematics is typeset only through the closed allow-list; undelimited notation remains consistently literal. Exact accepted JSON and lossless text remain authoritative. The evidence directory and authoring audit follow the scientific content.}\\par"
      : "\\textit{Deterministic reader presentation of accepted research fields. Explicitly delimited mathematics uses the closed Source allow-list. Unambiguous Latin-symbol and unit scripts may receive typography only; names and operands are not rewritten. Unsupported notation remains literal. Recognized authoring payload duplicates are indexed in the audit appendix; the separately supplied accepted JSON and lossless text retain every exact value and remain authoritative.}\\par",
    "\\hrule", "\\vspace{0.8em}", ...body, "\\end{document}", "",
  ].join("\n");
}

interface SourceLatexProcessResult {
  exitCode: number | null;
  timedOut: boolean;
}

async function runSourceLatexEngine(
  engine: "xelatex" | "pdflatex",
  workingDirectory: string,
): Promise<SourceLatexProcessResult> {
  return await new Promise<SourceLatexProcessResult>((resolve) => {
    let settled = false;
    let timedOut = false;
    const child = spawn(
      engine,
      ["-interaction=nonstopmode", "-halt-on-error", "-file-line-error", "artifact.tex"],
      {
        cwd: workingDirectory,
        stdio: "ignore",
        windowsHide: true,
      },
    );
    const finish = (exitCode: number | null): void => {
      if (settled) return;
      settled = true;
      clearTimeout(timeout);
      resolve({ exitCode, timedOut });
    };
    const timeout = setTimeout(() => {
      timedOut = true;
      child.kill();
      finish(null);
    }, 120_000);
    child.once("error", () => finish(null));
    child.once("exit", (code) => finish(code));
  });
}

async function promoteSourceAuthorityPdf(pendingPath: string, pdfPath: string): Promise<void> {
  const backupPath = `${pdfPath}.backup-${process.pid}-${Date.now()}`;
  let movedExisting = false;
  try {
    try {
      await fs.rename(pdfPath, backupPath);
      movedExisting = true;
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code;
      if (code !== "ENOENT") throw error;
    }
    await fs.rename(pendingPath, pdfPath);
    if (movedExisting) await fs.rm(backupPath, { force: true });
  } catch (error) {
    if (movedExisting) {
      await fs.rename(backupPath, pdfPath).catch(() => undefined);
    }
    throw error;
  } finally {
    await fs.rm(pendingPath, { force: true }).catch(() => undefined);
    await fs.rm(backupPath, { force: true }).catch(() => undefined);
  }
}

/**
 * Compile the exact bytes of the already-saved Source canonical TeX. Unlike the
 * shared workflow compiler this path performs no heading, citation, typography,
 * escaped-math, or list repair and creates no sibling `.render.tex`. Therefore a
 * presentation binding to canonicalTeXPath describes the PDF's real input.
 */
export async function writeSourceAuthorityCanonicalLatexPdf(
  pdfPath: string,
  canonicalTexPath: string,
): Promise<boolean> {
  const canonicalBytes = await fs.readFile(canonicalTexPath);
  await fs.mkdir(path.dirname(pdfPath), { recursive: true });
  const temporaryDirectory = await fs.mkdtemp(path.join(os.tmpdir(), "autophysicist-source-latex-"));
  const temporaryTexPath = path.join(temporaryDirectory, "artifact.tex");
  const temporaryPdfPath = path.join(temporaryDirectory, "artifact.pdf");
  const pendingPath = `${pdfPath}.pending-${process.pid}-${Date.now()}`;
  try {
    await fs.writeFile(temporaryTexPath, canonicalBytes);
    for (const engine of ["xelatex", "pdflatex"] as const) {
      await fs.rm(temporaryPdfPath, { force: true }).catch(() => undefined);
      const result = await runSourceLatexEngine(engine, temporaryDirectory);
      if (result.exitCode !== 0 || result.timedOut) continue;
      let pdfBytes: Buffer;
      try {
        pdfBytes = await fs.readFile(temporaryPdfPath);
      } catch {
        continue;
      }
      const pdfTail = pdfBytes.subarray(Math.max(0, pdfBytes.byteLength - 2_048)).toString("latin1");
      if (
        pdfBytes.byteLength < 512 ||
        pdfBytes.subarray(0, 5).toString("ascii") !== "%PDF-" ||
        !/%%EOF\s*$/.test(pdfTail)
      ) {
        continue;
      }
      await fs.writeFile(pendingPath, pdfBytes);
      await promoteSourceAuthorityPdf(pendingPath, pdfPath);
      return true;
    }
    return false;
  } finally {
    await fs.rm(pendingPath, { force: true }).catch(() => undefined);
    await fs.rm(temporaryDirectory, { recursive: true, force: true }).catch(() => undefined);
  }
}

function portablePdfText(value: string): string {
  return Array.from(value.replace(/\r\n?/g, "\n"))
    .map((character) => {
      const codePoint = character.codePointAt(0) ?? 0;
      if (character === "\n" || character === "\t" || (codePoint >= 0x20 && codePoint <= 0x7e)) {
        return character;
      }
      return unicodeCodePointLabel(character);
    })
    .join("");
}

/**
 * Last-resort presentation writer for hosts without a working TeX engine. It
 * writes only a literal, deterministic JSON listing. The JSON file remains the
 * canonical scientific artifact; this PDF can never repair or reinterpret it.
 */
export async function writeSourceAuthorityJsonPdf(
  pdfPath: string,
  artifactJson: unknown,
  kind: SourceAuthorityArtifactKind,
): Promise<void> {
  await fs.mkdir(path.dirname(pdfPath), { recursive: true });
  const temporaryPath = `${pdfPath}.pending-${process.pid}-${Date.now()}`;
  const serialized = portablePdfText(JSON.stringify(artifactJson, null, 2));
  try {
    await new Promise<void>((resolve, reject) => {
      const document = new PDFDocument({
        autoFirstPage: true,
        bufferPages: true,
        margins: { top: 42, right: 42, bottom: 42, left: 42 },
        size: "A4",
        info: { Title: SOURCE_AUTHORITY_TITLES[kind] },
      });
      const output = createWriteStream(temporaryPath);
      const fail = (error: Error) => reject(error);
      output.once("error", fail);
      document.once("error", fail);
      output.once("finish", resolve);
      document.pipe(output);
      document.font("Helvetica-Bold").fontSize(15).text(SOURCE_AUTHORITY_TITLES[kind]);
      document.moveDown(0.5);
      document
        .font("Helvetica-Oblique")
        .fontSize(8)
        .text(
          isRecordedSourceAssessment(artifactJson) ? sourceAuthorityPresentationNotice(artifactJson)
            : "Deterministic presentation copy. The accepted model-authored JSON is the scientific authority.",
        );
      document.moveDown(0.8);
      document.font("Courier").fontSize(6.5).text(serialized || "{}", {
        lineGap: 1,
        width: 511,
      });
      document.end();
    });
    await fs.rename(temporaryPath, pdfPath);
  } catch (error) {
    await fs.rm(temporaryPath, { force: true }).catch(() => undefined);
    throw error;
  }
}
