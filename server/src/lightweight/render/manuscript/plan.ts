// The main file of a manuscript PDF (implementation plan M13a item 2; charter 6; decision D11). The rule is fixed and looks at file names
// and at one thing in a .tex file: whether a line declares \documentclass. It never judges which file the author meant, never picks a
// manuscript by its name (the manuscript is what its delivery registered; researchRecords.ts) and never joins files:
//   exactly one registered .tex file declares \documentclass (on a line, before any %): REVTeX source, compiled as written;
//   otherwise exactly one registered .md, .markdown or .txt file (a stage body registered as the manuscript is body.md): a Markdown
//   manuscript, typeset by the application (article.ts);
//   otherwise no main file: no PDF is made, and the attempt is recorded as failed with the reason (the delivery is not affected).
// The format "none" is that last case. Which files are compiled with the main file is revtexSource.ts's (REVTeX) and figures.ts's
// (Markdown).

export type ManuscriptFormat = "markdown" | "revtex" | "none";

/** A registered manuscript file as the rule reads it: its task path, the name it is placed under, and its bytes. */
export interface PlanFile { path: string; name: string; bytes: Uint8Array }

export type ManuscriptPlan<T extends PlanFile> =
  | { format: "revtex" | "markdown"; main: T }
  | { format: "none"; reason: string };

const DOCUMENT_CLASS = /^[^%\r\n]*\\documentclass\b/m;
const MARKDOWN = /\.(?:md|markdown|txt)$/i;

/** Whether a .tex file's text declares \documentclass on a line before any comment sign. */
export const declaresDocumentClass = (bytes: Uint8Array) => DOCUMENT_CLASS.test(Buffer.from(bytes).toString("utf8"));

/** Decision D11 (A): the main file of the registered manuscript files, or why there is none. */
export function planManuscript<T extends PlanFile>(files: readonly T[]): ManuscriptPlan<T> {
  const tex = files.filter(file => /\.tex$/i.test(file.name) && declaresDocumentClass(file.bytes));
  if (tex.length === 1) return { format: "revtex", main: tex[0] };
  const names = (list: readonly T[]) => list.map(file => file.name).join(", ");
  if (tex.length > 1)
    return { format: "none", reason: `${tex.length} manuscript files are .tex files that declare \\documentclass (${names(tex)}), so the main file is not known` };
  const markdown = files.filter(file => MARKDOWN.test(file.name));
  if (markdown.length === 1) return { format: "markdown", main: markdown[0] };
  return { format: "none", reason: markdown.length
    ? `no manuscript file is a .tex file that declares \\documentclass, and ${markdown.length} are Markdown or text files (${names(markdown)}), so the main file is not known`
    : `no manuscript file is a .tex file that declares \\documentclass or a Markdown or text file (.md, .markdown, .txt): ${names(files) || "none"}` };
}
