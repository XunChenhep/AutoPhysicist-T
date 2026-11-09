// An independent reading of a split answer (review of M3: the fuzz tests checked that the pieces cover
// the answer, not what was delivered). From the pieces of splitAnswer alone it derives what a delivery
// must contain, the plain way (every section by filtering the pieces again): the body is the body
// pieces with every tool request block and its separator line; the research note is the last
// non-empty research note section; issues are the non-empty issues sections; each file block is the
// text of its section. interpretAnswer's result is compared with it.
import { splitAnswer, type DeliveryAnswer, type Piece } from "../../../src/lightweight/splitter.js";

export interface ExpectedDelivery { body: string; researchNote: string | null; issues: string[]; files: DeliveryAnswer["files"]; structured: boolean }

export function expectedDelivery(text: string, manuscriptStage: boolean): ExpectedDelivery {
  const split = splitAnswer(text);
  const slice = (piece: Piece) => text.slice(piece.start, piece.end);
  const section = (kind: Piece["kind"], number: number | undefined) => split.pieces.filter(piece => piece.kind === kind && piece.section === number).map(slice).join("");
  const markers = split.pieces.filter(piece => piece.kind === "marker");
  const structured = markers.some(piece => piece.marker !== "tool_requests");
  if (!structured && !markers.length) return { body: text, researchNote: null, issues: [], files: [], structured: false };
  // Only tool request separators (a block that is not executed): the block stays in the body as written.
  let body = split.pieces.filter(piece => piece.kind === "body" || piece.kind === "tool_block" || piece.marker === "tool_requests").map(slice).join("");
  if (!body.trim()) body = text;
  const notes = markers.filter(piece => piece.marker === "research_note").map(piece => section("research_note", piece.section)).filter(note => note.trim());
  const issues = markers.filter(piece => piece.marker === "issues").map(piece => section("issues", piece.section)).filter(item => item.trim());
  const files = markers.filter(piece => piece.marker === "file" || piece.marker === "manuscript_file").map(piece => ({
    givenName: piece.name ?? "",
    content: section(piece.marker === "manuscript_file" ? "manuscript_file" : "file", piece.section),
    manuscript: piece.marker === "manuscript_file" && manuscriptStage,
    terminated: markers.some(end => end.marker === "end_file" && end.section === piece.section),
  }));
  return { body, researchNote: notes.at(-1) ?? null, issues, files, structured: true };
}

/** The products of a delivery answer in the shape of ExpectedDelivery. */
export function deliveredProducts(answer: DeliveryAnswer): ExpectedDelivery {
  return { body: answer.body, researchNote: answer.researchNote, issues: answer.issues, files: answer.files, structured: answer.structured };
}
