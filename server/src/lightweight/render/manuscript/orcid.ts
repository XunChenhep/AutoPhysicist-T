import { ORCID_UNAUTHENTICATED_ICON_BASE64 } from "./orcidIcon.js";

export const ORCID_ICON_FILE = "orcid-unauthenticated.png";

// XeLaTeX places one URI annotation over the measured icon. Loading hyperref
// for a single link would also patch the document's REVTeX cross references.
// Only authorOrcidUrl's restricted HTTPS URI can enter this PDF string.
export const ORCID_LINK_PREAMBLE = [
  "\\newsavebox{\\APAuthorOrcidBox}",
  "\\DeclareRobustCommand{\\APAuthorOrcid}[1]{\\nobreak\\hspace{.5em}%",
  `  \\begingroup\\sbox{\\APAuthorOrcidBox}{\\raisebox{-.15em}{\\includegraphics[height=1em]{${ORCID_ICON_FILE}}}}%`,
  "  \\special{pdf:ann width \\the\\wd\\APAuthorOrcidBox\\space height \\the\\ht\\APAuthorOrcidBox\\space depth \\the\\dp\\APAuthorOrcidBox\\space",
  "    << /Subtype /Link /Border [0 0 0] /A << /S /URI /URI (#1) >> >>}%",
  "  \\usebox{\\APAuthorOrcidBox}\\endgroup}",
];

/** Check the submitted iD's shape and ISO 7064 MOD 11-2 digit. This only
 * validates the identifier syntax. It does not establish record ownership. */
export function authorOrcidUrl(value: string): string | undefined {
  const id = /^(?:https?:\/\/orcid\.org\/)?(\d{4}-\d{4}-\d{4}-\d{3}[\dX])$/i.exec(value.trim())?.[1]?.toUpperCase();
  if (!id) return undefined;
  const digits = id.replaceAll("-", "");
  let total = 0;
  for (const digit of digits.slice(0, -1)) total = (total + Number(digit)) * 2;
  const check = (12 - total % 11) % 11;
  if (digits.at(-1) !== (check === 10 ? "X" : String(check))) return undefined;
  return `https://orcid.org/${id}`;
}

/** The bundled artwork is placed beside manuscript.tex so a source export
 * can be compiled again without accessing an ORCID endpoint. */
export function manuscriptOrcidIcon(): { path: string; bytes: Buffer } {
  return { path: ORCID_ICON_FILE, bytes: Buffer.from(ORCID_UNAUTHENTICATED_ICON_BASE64, "base64") };
}
