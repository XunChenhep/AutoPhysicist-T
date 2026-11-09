import type { ManuscriptFigureManifestEntry } from "./manuscriptFigureAssets.js";
import { analyzeManuscriptAuthorFormat, parseManuscriptAuthorBlocks } from "./manuscriptAuthorFormat.js";

export const MANUSCRIPT_DELIVERY_INSPECTION_VERSION = "v4-manuscript-delivery-inspection-v1";
export const MANUSCRIPT_DELIVERY_INSPECTION_LIMITS = { maxObservations: 12, maxJsonBytes: 4096 } as const;
const CODES = ["author_names_absent", "duplicate_equation_label", "duplicate_bibliography_id", "unresolved_explicit_citation",
  "table_caption_without_authored_body", "unsupported_authored_table", "figure_reference_missing_target",
  "figure_reference_not_embedded", "raster_nominal_resolution", "compile_missing_glyph", "compile_overfull_box",
  "compile_unresolved_reference"] as const;
export type ManuscriptDeliveryObservationCode = typeof CODES[number];
export interface ManuscriptDeliveryObservation {
  code: ManuscriptDeliveryObservationCode;
  /** JSON Pointer rooted at this function's input: /manuscript, /authors, /figures or /finalPassCompileLog. */
  location: string;
  message: string;
  /** UTF-16 source offset into the pointed-to string, never a rewritten excerpt. */
  offset?: number;
  relatedLocation?: string;
  relatedOffset?: number;
  raster?: { widthPixels: number; heightPixels: number; nominalWidthInches: number; nominalHeightInches: number; nominalPixelsPerInch: number };
}
const RESPONSIBILITIES = [
  { topic: "scientific_consistency", recordIn: ["findings", "checks"], instruction: "Assess definitions, normalization, equation reuse and uncertainty or fit-band meaning against evidence; syntax checks decide none of these." },
  { topic: "current_scope", recordIn: ["findings", "checks", "claimAssessments"], instruction: "Check retained claims, current scope, limitations and comparison support against supplied accepted records." },
  { topic: "reproducibility", recordIn: ["findings", "checks", "evidenceCompleteness"], instruction: "Assess whether the supplied methods, inputs, software and recorded outputs support reproduction." },
  { topic: "citations", recordIn: ["findings", "checks", "citationAudit"], instruction: "Check source identity, relevance, actual claim support and applicable declarations; a resolved citation token proves identity only." },
  { topic: "review_provenance", recordIn: ["reviewMode", "reviewerIdentity", "reviewedArtifactIds", "findings"], instruction: "Disclose actual review context and evidence read; no local observation establishes reviewer independence or a scientific pass." },
] as const;
export interface ManuscriptDeliveryInspection {
  schemaVersion: typeof MANUSCRIPT_DELIVERY_INSPECTION_VERSION;
  scientificAssessment: false;
  observations: ManuscriptDeliveryObservation[];
  observationCounts: Record<ManuscriptDeliveryObservationCode, number>;
  totalObservationCount: number;
  omittedObservationCount: number;
  recognizedTableCount: number;
  explicitCitationCount: number;
  reviewResponsibilities: Array<{ topic: string; recordIn: string[]; instruction: string }>;
}
export interface ManuscriptDeliveryInspectionInput {
  manuscript: unknown;
  authors?: readonly { name: string }[];
  /** Callers supply the already validated projection. This inspection grants no asset/evidence authority. */
  figures?: readonly ManuscriptFigureManifestEntry[];
  finalPassCompileLog?: string;
}
function record(value: unknown): Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {};
}
function rows(value: unknown): unknown[] { return Array.isArray(value) ? value : []; }
function count(value: unknown): value is number { return Number.isSafeInteger(value) && Number(value) >= 0; }
function explicitTableCaption(value: unknown): boolean {
  return typeof value === "string" && /^\s*(?:Table(?:\s+(?:[A-Za-z0-9.-]+|\[[^\]\r\n]+\]))?\s*[:.]|表\s*[A-Za-z0-9一二三四五六七八九十.-]*\s*[:：.])/iu.test(value);
}

/** Compile output contains both passes. Only the last dispatched pass can describe remaining diagnostics. */
export function finalManuscriptCompilePassLog(log: string): string {
  let start = 0;
  for (const marker of log.matchAll(/^--- XeLaTeX pass \d+ \(no shell escape\) ---\s*$/gm)) start = marker.index! + marker[0].length;
  return log.slice(start);
}

interface LabelOccurrence { id: string; location: string; offset: number }
function* equationLabels(manuscript: Record<string, unknown>): Generator<LabelOccurrence> {
  const fields: Array<{ text: string; location: string }> = [];
  for (const [index, section] of rows(manuscript.sections).entries()) {
    const text = record(section).text;
    if (typeof text === "string") fields.push({ text, location: `/manuscript/sections/${index}/text` });
  }
  for (const { text, location } of fields) for (const block of parseManuscriptAuthorBlocks(text)) {
    // Unsupported/coded text is not a displayed equation and table-cell math is not numbered by the renderer.
    if (block.kind !== "prose") continue;
    const source = block.text;
    const escaped = (index: number) => {
      let slashes = 0; while (index > 0 && source[--index] === "\\") slashes++;
      return slashes % 2 === 1;
    };
    for (let at = 0; at < source.length; at++) {
      if (escaped(at)) continue;
      const opening = source.startsWith("\\(", at) ? "\\(" : source.startsWith("\\[", at) ? "\\["
        : source.startsWith("$$", at) ? "$$" : source[at] === "$" ? "$" : undefined;
      if (!opening) continue;
      const closing = opening === "\\(" ? "\\)" : opening === "\\[" ? "\\]" : opening;
      let end = source.indexOf(closing, at + opening.length);
      while (end >= 0 && escaped(end)) end = source.indexOf(closing, end + closing.length);
      if (end < 0) continue;
      let prefixEnd = at;
      while (prefixEnd > 0 && /\s/.test(source[prefixEnd - 1])) prefixEnd--;
      const prefixStart = source.lastIndexOf("(", prefixEnd - 1);
      const prefix = prefixStart >= 0 ? /^\((E[0-9]+[a-z]?)\)$/.exec(source.slice(prefixStart, prefixEnd)) : null;
      if (prefix) yield { id: prefix[1], location, offset: block.startOffset + prefixStart };
      const body = source.slice(at + opening.length, end);
      for (const tag of body.matchAll(/\\tag\*?\{([^{}\r\n]{1,64})\}/g)) {
        if (!escaped(at + opening.length + tag.index!))
          yield { id: tag[1], location, offset: block.startOffset + at + opening.length + tag.index! };
      }
      at = end + closing.length - 1;
    }
  }
}

/** Pure, bounded display observations. No file access, compilation, calls, semantic verdicts or source mutation. */
export function inspectManuscriptDelivery(input: ManuscriptDeliveryInspectionInput): ManuscriptDeliveryInspection {
  const manuscript = record(input.manuscript), analysis = analyzeManuscriptAuthorFormat(input.manuscript);
  const result: ManuscriptDeliveryInspection = {
    schemaVersion: MANUSCRIPT_DELIVERY_INSPECTION_VERSION, scientificAssessment: false, observations: [],
    observationCounts: Object.fromEntries(CODES.map(code => [code, 0])) as Record<ManuscriptDeliveryObservationCode, number>,
    totalObservationCount: 0, omittedObservationCount: 0, recognizedTableCount: analysis.recognizedTableCount,
    explicitCitationCount: analysis.citationOccurrences.length,
    reviewResponsibilities: RESPONSIBILITIES.map(item => ({ ...item, recordIn: [...item.recordIn] })),
  };
  const add = (observation: ManuscriptDeliveryObservation) => {
    result.observationCounts[observation.code]++; result.totalObservationCount++;
    if (result.observations.length < MANUSCRIPT_DELIVERY_INSPECTION_LIMITS.maxObservations) result.observations.push(observation);
  };
  if (input.authors !== undefined && !input.authors.some(author => typeof author.name === "string" && author.name.trim()))
    add({ code: "author_names_absent", location: "/authors", message: "The supplied author snapshot has no nonempty author name; no byline can be projected from it." });
  const labels = new Map<string, LabelOccurrence>();
  for (const label of equationLabels(manuscript)) {
    const earlier = labels.get(label.id);
    if (earlier) add({ code: "duplicate_equation_label", location: label.location, offset: label.offset,
      relatedLocation: earlier.location, relatedOffset: earlier.offset,
      message: "This explicit equation label also occurs at the related location. Reuse may be intentional; no mathematical inconsistency is inferred." });
    else labels.set(label.id, label);
  }
  const bibliography = new Map<string, number>();
  for (const [index, raw] of rows(manuscript.bibliography).entries()) {
    const id = record(raw).id;
    if (typeof id !== "string" || !id) continue;
    const earlier = bibliography.get(id);
    if (earlier !== undefined) add({ code: "duplicate_bibliography_id", location: `/manuscript/bibliography/${index}/id`,
      relatedLocation: `/manuscript/bibliography/${earlier}/id`, message: "This bibliography ID occurs more than once; an explicit citation cannot uniquely select one entry." });
    else bibliography.set(id, index);
  }
  for (const citation of analysis.citationOccurrences) if (!citation.resolved)
    add({ code: "unresolved_explicit_citation", location: `/manuscript${citation.path}`, offset: citation.offset,
      message: "This explicit citation token does not resolve to one uniquely identified bibliography entry. Ordinary prose citations are not assessed." });
  for (const block of analysis.unsupportedTableBlocks) add({ code: "unsupported_authored_table", location: `/manuscript/sections/${block.sectionIndex}/text`,
    offset: block.startOffset, message: "This authored table-like block is outside the bounded supported table syntax or layout; its text stays literal." });
  const renderedTableIds = new Set(analysis.renderedTableReferenceIds);
  for (const [index, raw] of rows(manuscript.figureTableReferences).entries()) {
    const reference = record(raw), location = `/manuscript/figureTableReferences/${index}`;
    if (typeof reference.id === "string" && renderedTableIds.has(reference.id)) continue;
    if (explicitTableCaption(reference.caption)) {
      if (!analysis.recognizedTableCount) add({ code: "table_caption_without_authored_body", location: `${location}/caption`,
        message: "This explicit table caption is present, but no supported authored table body was found in section text. No numeric table is reconstructed from captions." });
      continue;
    }
    if (typeof reference.evidenceArtifactId !== "string" || !reference.evidenceArtifactId.trim() || typeof reference.locator !== "string" || !reference.locator.trim()) {
      add({ code: "figure_reference_missing_target", location,
        message: "This material reference has no explicit evidence artifact ID or locator. The inspection does not infer a replacement target." });
      continue;
    }
    if (input.figures !== undefined) {
      const matches = input.figures.filter(figure => figure.referenceId === reference.id);
      if (matches.length !== 1 || matches[0].status !== "embedded") add({ code: "figure_reference_not_embedded", location,
        message: "This non-table reference has no uniquely embedded asset in the supplied validated figure projection; consult that projection's recorded reason." });
    }
  }
  if (input.figures !== undefined) for (const [index, figure] of input.figures.entries()) {
    if (figure.status !== "embedded" || !["image/png", "image/jpeg"].includes(String(figure.mediaType)) || !count(figure.width)
      || !count(figure.height) || !figure.width || !figure.height) continue;
    // APS 10pt reprint uses 42.5pc x 56pc. Match the renderer's 0.70 textwidth / 0.42 textheight box.
    // This is nominal layout geometry, not a measurement of the final PDF or a journal DPI requirement.
    const width = Math.min(0.70 * 510 / 72.27, 0.42 * 672 / 72.27 * figure.width / figure.height);
    const round = (value: number) => Math.round(value * 1_000_000) / 1_000_000;
    add({ code: "raster_nominal_resolution", location: `/figures/${index}`,
      message: "Resolution at the current nominal PRD image box is advisory; inspect labels at final size. No journal threshold, upscaling or visual/scientific pass is implied.",
      raster: { widthPixels: figure.width, heightPixels: figure.height, nominalWidthInches: round(width),
        nominalHeightInches: round(width * figure.height / figure.width), nominalPixelsPerInch: round(figure.width / width) } });
  }
  if (input.finalPassCompileLog !== undefined) {
    const log = finalManuscriptCompilePassLog(input.finalPassCompileLog), baseOffset = input.finalPassCompileLog.length - log.length;
    const patterns: Array<{ code: ManuscriptDeliveryObservationCode; pattern: RegExp; message: string }> = [
      { code: "compile_missing_glyph", pattern: /Missing character:|missing glyph|not contain[^\r\n]*glyph/gi, message: "The final compile pass reports a missing character or glyph." },
      { code: "compile_overfull_box", pattern: /Overfull \\[hv]box/g, message: "The final compile pass reports an overfull box; inspect the corresponding rendered area." },
      { code: "compile_unresolved_reference", pattern: /(?:LaTeX|Package natbib) Warning:[^\r\n]*(?:undefined|Rerun to get (?:cross-references|citations) (?:right|correct))|\(natbib\)[^\r\n]*Rerun to get citations correct/gi,
        message: "The final compile pass reports unresolved or unsettled references/citations; this does not assess scientific citation support." },
    ];
    for (const { code, pattern, message } of patterns) for (const match of log.matchAll(pattern))
      add({ code, location: "/finalPassCompileLog", offset: baseOffset + match.index!, message });
  }
  result.omittedObservationCount = result.totalObservationCount - result.observations.length;
  while (Buffer.byteLength(JSON.stringify(result), "utf8") > MANUSCRIPT_DELIVERY_INSPECTION_LIMITS.maxJsonBytes && result.observations.length) {
    result.observations.pop(); result.omittedObservationCount++;
  }
  return result;
}

/** Receipt shape/integrity guard only. It cannot establish that an observation is scientifically correct. */
export function validateManuscriptDeliveryInspection(value: unknown): asserts value is ManuscriptDeliveryInspection {
  const data = record(value), counts = record(data.observationCounts), observations = rows(data.observations);
  const fail = () => { throw new TypeError("Invalid bounded manuscript delivery inspection."); };
  const keys = ["schemaVersion", "scientificAssessment", "observations", "observationCounts", "totalObservationCount", "omittedObservationCount",
    "recognizedTableCount", "explicitCitationCount", "reviewResponsibilities"];
  if (Object.keys(data).length !== keys.length || Object.keys(data).some(key => !keys.includes(key))
    || data.schemaVersion !== MANUSCRIPT_DELIVERY_INSPECTION_VERSION || data.scientificAssessment !== false
    || !Array.isArray(data.observations) || observations.length > MANUSCRIPT_DELIVERY_INSPECTION_LIMITS.maxObservations
    || ![data.totalObservationCount, data.omittedObservationCount, data.recognizedTableCount, data.explicitCitationCount].every(count)
    || Object.keys(counts).length !== CODES.length || CODES.some(code => !count(counts[code]))
    || CODES.reduce((sum, code) => sum + Number(counts[code]), 0) !== data.totalObservationCount
    || Number(data.totalObservationCount) - observations.length !== data.omittedObservationCount
    || JSON.stringify(data.reviewResponsibilities) !== JSON.stringify(RESPONSIBILITIES)
    || Buffer.byteLength(JSON.stringify(value), "utf8") > MANUSCRIPT_DELIVERY_INSPECTION_LIMITS.maxJsonBytes) fail();
  const seen = new Map<ManuscriptDeliveryObservationCode, number>();
  const pointer = (item: unknown) => typeof item === "string" && /^\/(?:manuscript(?:\/(?:[A-Za-z]+|\d+))*|authors|figures\/\d+|finalPassCompileLog)$/.test(item);
  for (const raw of observations) {
    const item = record(raw), code = item.code as ManuscriptDeliveryObservationCode;
    if (!CODES.includes(code) || !pointer(item.location) || typeof item.message !== "string" || !item.message || item.message.length > 300
      || Object.keys(item).some(key => !["code", "location", "message", "offset", "relatedLocation", "relatedOffset", "raster"].includes(key))
      || item.offset !== undefined && !count(item.offset) || item.relatedLocation !== undefined && !pointer(item.relatedLocation)
      || item.relatedOffset !== undefined && (!count(item.relatedOffset) || item.relatedLocation === undefined)) fail();
    if (item.raster !== undefined) {
      const raster = record(item.raster), rasterKeys = ["widthPixels", "heightPixels", "nominalWidthInches", "nominalHeightInches", "nominalPixelsPerInch"];
      if (code !== "raster_nominal_resolution" || Object.keys(raster).length !== rasterKeys.length
        || rasterKeys.some(key => typeof raster[key] !== "number" || !Number.isFinite(raster[key]) || Number(raster[key]) <= 0)) fail();
    } else if (code === "raster_nominal_resolution") fail();
    seen.set(code, (seen.get(code) ?? 0) + 1);
    if (seen.get(code)! > Number(counts[code])) fail();
  }
}
