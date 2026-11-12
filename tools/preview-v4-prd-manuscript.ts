// Local presentation preview only. Reads frozen records; cannot advance science.
import { promises as fs } from "node:fs";
import path from "node:path";
import { createHash, randomUUID } from "node:crypto";
import { V4SessionStore } from "../server/src/v4/sessionStore.js";
import { V4BlobStore } from "../server/src/v4/blobStore.js";
import { CompactSessionStore } from "../server/src/v4/compactSessionStore.js";
import { V4PresentationService } from "../server/src/v4/presentation.js";
import { V4WorkspaceMetadataStore } from "../server/src/v4/workspaceMetadata.js";
import { collectManuscriptFigureAssets } from "../server/src/v4/manuscriptFigureAssets.js";

const option = (name: string) => process.argv.find(arg => arg.startsWith(`--${name}=`))?.slice(name.length + 3);
const sessionId = option("session");
const edition = option("edition");
if (!sessionId || !/^v4-[A-Za-z0-9_-]+$/.test(sessionId) || !edition || !/^[a-z0-9-]{1,60}$/.test(edition))
  throw new Error("Supply --session=v4-... and a unique --edition=lowercase-name. No record has been changed.");
const output = path.resolve("output/pdf", edition);
await fs.mkdir(output, { recursive: true });
const store = new CompactSessionStore({ store: new V4SessionStore(path.resolve("app-data/v4/sessions")),
  blobs: new V4BlobStore({ rootPath: path.resolve("app-data/v4/blobs") }) });
const metadata = new V4WorkspaceMetadataStore({ rootPath: path.resolve("app-data/v4/workspace-metadata") });
const frozen = await store.read(sessionId);
if (!frozen) throw new Error("No frozen session exists for this preview.");
const before = JSON.stringify(frozen);
const metadataBefore = JSON.stringify(await metadata.read());
const service = new V4PresentationService({ rootPath: path.join(output, "qa/presentations"),
  readSession: id => store.read(id), readAuthors: async id => (await metadata.read()).items.find(item => item.sessionId === id)?.authors ?? [] });
try {
  const receipt = await service.render(sessionId, "manuscript_draft", { requestId: `prd-preview-${randomUUID()}`, retry: true });
  await fs.writeFile(path.join(output, "receipt.json"), JSON.stringify(receipt, null, 2) + "\n", { flag: "wx" });
  for (const kind of ["tex", "text", "log", ...(receipt.status === "succeeded" ? ["pdf"] : [])] as const) {
    const typedKind = kind as "tex" | "text" | "log" | "pdf";
    const file = await service.readFile(sessionId, "manuscript_draft", receipt.attemptId, typedKind);
    await fs.writeFile(path.join(output, `manuscript-prd.${kind === "text" ? "txt" : kind}`), file.bytes, { flag: "wx" });
  }
  const manuscript = frozen.artifacts.find(artifact => artifact.id === receipt.artifactId);
  if (!manuscript) throw new Error("The preview has no matching frozen manuscript.");
  const figures = collectManuscriptFigureAssets(frozen, manuscript);
  if (figures.manifestSha256 !== receipt.figureManifestSha256) throw new Error("Preview figure manifest differs from the frozen export inputs.");
  for (const asset of figures.assets) await fs.writeFile(path.join(output, asset.fileName), asset.bytes, { flag: "wx" });
  await fs.writeFile(path.join(output, "README.txt"), [
    "Physical Review D / APS REVTeX 4.2 local manuscript presentation", "",
    "Compile manuscript-prd.tex twice with XeLaTeX and -no-shell-escape. Keep the figure-*.png/jpg files beside the TeX file.",
    "The source uses the APS REVTeX 4.2 PRD reprint class, available in TeX Live. See https://journals.aps.org/revtex/ .", "",
    "This is a separately generated presentation, not a corrected scientific manuscript or publication approval.",
    "Accepted prose, mathematical definitions and limitations are preserved. Known scientific inconsistencies are not silently repaired by formatting.",
    "Figure bytes are original recorded execution outputs. Receipt.json preserves their selection, hashes and review roles; illustration-only is not pixel-level scientific validation.",
    "Names are read only from the saved Author Information of this session. An empty saved list produces no invented byline.",
    `Frozen session: ${sessionId}`, `Accepted manuscript SHA256: ${receipt.authoritySha256}`, "",
  ].join("\n"), { flag: "wx" });
  if (before !== JSON.stringify(await store.read(sessionId)) || metadataBefore !== JSON.stringify(await metadata.read()))
    throw new Error("Frozen session or saved metadata changed during preview; inspect before continuing.");
  console.log(JSON.stringify({ sessionId, status: receipt.status, error: receipt.error, renderer: receipt.rendererVersion,
    frozenSessionSha256: createHash("sha256").update(before).digest("hex"), scientificAuthorityChanged: false,
    savedAuthorsChanged: false, output }));
  if (receipt.status !== "succeeded") process.exitCode = 1;
} finally { service.dispose(); }
