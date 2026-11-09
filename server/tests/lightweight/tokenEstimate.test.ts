// The local token estimate (modelLimits.ts; charter 5, 9.1): it only arranges how materials are provided against a
// model limit the user declared, and never refuses, withholds or pauses a request. M9 review G6: the estimate (one
// token per two ASCII characters) had been set on what the blind device measured, the growth of the author's
// context, which also holds the line-number prefixes and tool wrapping of its reads; against the request text alone it
// was high, and it counted English prose about twice. These tests hold the estimate to the request text:
//   - M9's ten requests: derived numbers of their text only (no request text), against the Claude count of that text,
//     derived from the author's context less what the device adds (see M9_REQUEST_TEXT);
//   - real text of each kind the requests carry (helpers/tokenEstimateTexts.ts), against its GPT-2 BPE count and the
//     ratio of Claude's count to GPT-2's that M9's requests showed.
// Each bound is also checked to tell the previous estimate apart, so that it tests something.
// Offline: no tokenizer is loaded; the reference counts were counted once and are recorded with the texts.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import test from "node:test";
import { estimateFromCounts, estimateTokens, LETTERS_PER_TOKEN, tokenEstimateCounts, type TokenEstimateCounts } from "../../src/lightweight/modelLimits.js";
import { TOKEN_ESTIMATE_SAMPLES } from "./helpers/tokenEstimateTexts.js";

/** The estimate before the M9 review: one token per two ASCII characters, one per other character. */
const previousEstimate = (text: string) => {
  let ascii = 0;
  for (const char of text) if (char.charCodeAt(0) < 128) ascii++;
  return Math.ceil(ascii / 2) + ([...text].length - ascii);
};

test("the local estimate counts runs: a run of ASCII letters one token per three letters, other ASCII characters one each, a run of line feeds or of two or more spaces one, a single space nothing, a non-ASCII character one", () => {
  assert.equal(LETTERS_PER_TOKEN, 3);
  const cases: [string, number][] = [
    ["", 0], ["abc", 1], ["abcd", 2], ["the cat sat", 3], ["abcd ".repeat(10), 20],
    ["x^2 + y_1", 7], ["\\frac{a}{b}", 9], ["2024-01-30", 10], ["a\n\n\nb", 3], ["    indented", 4], ["a\tb\r\n", 5],
    ["公式".repeat(10), 20], ["é", 1], ["GeV⁻¹", 3],
  ];
  for (const [text, expected] of cases) assert.equal(estimateTokens(text), expected, JSON.stringify(text));
  assert.deepEqual(tokenEstimateCounts("Let  x = 12;\n\n  é\n"), { letterRunTokens: 2, otherAscii: 4, lineBreakRuns: 2, spaceRuns: 2, nonAscii: 1 });
  for (const sample of TOKEN_ESTIMATE_SAMPLES) assert.equal(estimateTokens(sample.text), estimateFromCounts(tokenEstimateCounts(sample.text)), sample.name);
});

/** How far above the lowest Claude count the estimate may be on prose: at most 1.35 times (measured: 1.28 on req-0001, 1.24 and 1.30 on the prose samples). */
const PROSE_FACTOR = 1.35;

/**
 * M9's ten requests (run-01-blind: arXiv:2512.01836, Source stages 1-4), numbers only. The text is what the author
 * read of the request in the reads with nothing else between them (the whole request, less 0.2-0.4 % for req-0002 to
 * req-0005), line-number prefixes removed: what the estimate counts in it, its ASCII characters and its GPT-2 BPE count.
 * claudeTokens is the Claude count of that text: the growth of the author's context over those reads (usage input +
 * cache read + cache creation, less the output of the call before), less what the device adds around the request, each
 * line's number prefix (2 to 4 tokens) and each Read's wrapping (10 to 50 tokens); the pair is [lowest, highest] over
 * those ranges. A real API request carries the request text alone (transport.ts). Derivation:
 * output/lightweight-impl/M9/analysis/g6-token-estimate/ (features2.py, m9-features2.json; ignored by git).
 */
const M9_REQUEST_TEXT: { request: string; counts: TokenEstimateCounts; ascii: number; claudeTokens: [number, number]; gpt2Tokens: number }[] = [
  { request: "req-0001", counts: { letterRunTokens: 7_367, otherAscii: 1_324, lineBreakRuns: 113, spaceRuns: 21, nonAscii: 0 }, ascii: 23_404, claudeTokens: [6_873, 7_253], gpt2Tokens: 5_328 },
  { request: "req-0002", counts: { letterRunTokens: 25_465, otherAscii: 15_402, lineBreakRuns: 1_291, spaceRuns: 791, nonAscii: 24 }, ascii: 93_945, claudeTokens: [36_809, 40_055], gpt2Tokens: 31_349 },
  { request: "req-0003", counts: { letterRunTokens: 26_437, otherAscii: 15_595, lineBreakRuns: 1_350, spaceRuns: 820, nonAscii: 26 }, ascii: 97_760, claudeTokens: [37_921, 41_351], gpt2Tokens: 32_359 },
  { request: "req-0004", counts: { letterRunTokens: 44_220, otherAscii: 29_850, lineBreakRuns: 2_723, spaceRuns: 960, nonAscii: 593 }, ascii: 164_331, claudeTokens: [68_196, 74_664], gpt2Tokens: 57_671 },
  { request: "req-0005", counts: { letterRunTokens: 45_269, otherAscii: 31_425, lineBreakRuns: 2_778, spaceRuns: 993, nonAscii: 630 }, ascii: 169_319, claudeTokens: [71_407, 77_993], gpt2Tokens: 60_185 },
  { request: "req-0006", counts: { letterRunTokens: 23_067, otherAscii: 14_725, lineBreakRuns: 723, spaceRuns: 260, nonAscii: 188 }, ascii: 83_017, claudeTokens: [34_034, 36_056], gpt2Tokens: 27_523 },
  { request: "req-0007", counts: { letterRunTokens: 89_924, otherAscii: 53_253, lineBreakRuns: 2_585, spaceRuns: 1_116, nonAscii: 631 }, ascii: 320_918, claudeTokens: [130_532, 137_524], gpt2Tokens: 103_292 },
  { request: "req-0008", counts: { letterRunTokens: 171_161, otherAscii: 96_591, lineBreakRuns: 4_672, spaceRuns: 2_011, nonAscii: 729 }, ascii: 604_678, claudeTokens: [246_898, 259_972], gpt2Tokens: 192_924 },
  { request: "req-0009", counts: { letterRunTokens: 242_473, otherAscii: 139_439, lineBreakRuns: 6_988, spaceRuns: 2_496, nonAscii: 1_025 }, ascii: 857_376, claudeTokens: [352_999, 372_141], gpt2Tokens: 275_181 },
  { request: "req-0010", counts: { letterRunTokens: 275_817, otherAscii: 168_241, lineBreakRuns: 8_495, spaceRuns: 2_757, nonAscii: 1_091 }, ascii: 980_988, claudeTokens: [411_960, 434_698], gpt2Tokens: 321_859 },
];
/** req-0001 is mostly prose (letters and spaces are 94 % of its text, 79-83 % of the others'); the estimate is higher there (1.28 times the lowest count; the others at most 1.17). */
const upperFactor = (request: string) => (request === "req-0001" ? PROSE_FACTOR : 1.2);

test("M9 review G6: on the text of M9's ten requests the estimate is at least the highest Claude count derived for the text alone and at most 1.2 times the lowest (1.35 for req-0001, mostly prose); the previous estimate was above those bounds", () => {
  const previousOver: string[] = [];
  for (const { request, counts, ascii, claudeTokens: [lowest, highest] } of M9_REQUEST_TEXT) {
    const estimate = estimateFromCounts(counts);
    assert.ok(estimate >= highest, `${request}: estimate ${estimate} below the highest derived count ${highest}`);
    assert.ok(estimate <= upperFactor(request) * lowest, `${request}: estimate ${estimate} over ${upperFactor(request)} times the lowest derived count ${lowest}`);
    const previous = Math.ceil(ascii / 2) + counts.nonAscii;
    assert.ok(previous >= highest, `${request}: the previous estimate was not below it either`);
    if (previous > upperFactor(request) * lowest) previousOver.push(request);
  }
  assert.deepEqual(previousOver, ["req-0001", "req-0002", "req-0003", "req-0004", "req-0006", "req-0007", "req-0008", "req-0009"], "the upper bounds tell the previous estimate apart");
});

const ratios = M9_REQUEST_TEXT.map(({ claudeTokens: [lowest, highest], gpt2Tokens }) => ({ lowest: lowest / gpt2Tokens, highest: highest / gpt2Tokens }));
/** Claude's count over GPT-2's on req-0001 (mostly prose), lowest and highest: about 1.29 and 1.36. */
const PROSE_RATIO = ratios[0];
/** Over all ten requests: about 1.17 and 1.36. */
const ANY_RATIO = { lowest: Math.min(...ratios.map(ratio => ratio.lowest)), highest: Math.max(...ratios.map(ratio => ratio.highest)) };

test("M9 review G6: on real English prose the estimate is at least the Claude count M9's prose ratio implies and at most 1.35 times the lowest such count (the previous estimate was 1.8-1.9 times); on real TeX, BibTeX, a listing and hex it stays within M9's range of ratios", () => {
  assert.ok(PROSE_RATIO.lowest > 1.28 && PROSE_RATIO.highest < 1.37 && ANY_RATIO.lowest > 1.17 && ANY_RATIO.highest < 1.37, JSON.stringify({ PROSE_RATIO, ANY_RATIO }));
  const seen = { prose: 0, markup: 0 };
  for (const sample of TOKEN_ESTIMATE_SAMPLES) {
    assert.equal(createHash("sha256").update(sample.text, "utf8").digest("hex"), sample.sha256, `${sample.name}: the text is the one whose GPT-2 count is recorded`);
    const estimate = estimateTokens(sample.text), previous = previousEstimate(sample.text), gpt2 = sample.gpt2Tokens;
    seen[sample.kind]++;
    if (sample.kind === "prose") {
      // GPT-2 and Claude both count English words well; req-0001 gives the ratio between them for prose.
      assert.ok(estimate >= PROSE_RATIO.highest * gpt2, `${sample.name}: estimate ${estimate} below ${PROSE_RATIO.highest.toFixed(3)} x ${gpt2}`);
      assert.ok(estimate <= PROSE_FACTOR * PROSE_RATIO.lowest * gpt2, `${sample.name}: estimate ${estimate} over ${PROSE_FACTOR} x ${PROSE_RATIO.lowest.toFixed(3)} x ${gpt2}`);
      assert.ok(previous > 1.75 * PROSE_RATIO.lowest * gpt2, `${sample.name}: the previous estimate ${previous} counted prose far higher`);
    } else {
      // GPT-2 splits TeX commands and hex differently from Claude, and M9 gives Claude's count only for its mix of such
      // text; the markup samples are held to the range of ratios M9's requests showed.
      assert.ok(estimate >= ANY_RATIO.lowest * gpt2, `${sample.name}: estimate ${estimate} below ${ANY_RATIO.lowest.toFixed(3)} x ${gpt2}`);
      assert.ok(estimate <= 1.3 * ANY_RATIO.highest * gpt2, `${sample.name}: estimate ${estimate} over 1.3 x ${ANY_RATIO.highest.toFixed(3)} x ${gpt2}`);
    }
  }
  assert.deepEqual(seen, { prose: 2, markup: 4 });
  const previousOutside = TOKEN_ESTIMATE_SAMPLES.filter(sample => sample.kind === "markup")
    .filter(sample => { const previous = previousEstimate(sample.text); return previous < ANY_RATIO.lowest * sample.gpt2Tokens || previous > 1.3 * ANY_RATIO.highest * sample.gpt2Tokens; })
    .map(sample => sample.name);
  assert.deepEqual(previousOutside, ["LaTeX source", "search listing", "hex excerpt"], "the previous estimate fell below the range on TeX and hex and above it on the listing");
});
