import { promises as fs } from "node:fs";
import path from "node:path";

type WorkflowLocalSourceAsset = {
  assetType: string;
  status: string;
  localPath?: string;
};

export type WorkflowTexGraphicEntry = {
  texSourcePath: string;
  graphicReference: string;
  resolvedLocalPath?: string;
  label?: string;
  caption?: string;
  figureNumber?: number;
  figureReferenceLabel?: string;
  note: string;
};

export type WorkflowTexGraphicsManifest = {
  summary: string;
  warnings: string[];
  entries: WorkflowTexGraphicEntry[];
};

type BuildWorkflowTexGraphicsManifestOptions = {
  dataDirectory: string;
  assets: WorkflowLocalSourceAsset[];
};

function compactWhitespace(value: string): string {
  return value.replace(/\s+/g, " ").trim();
}

function normalizePathLike(value: string): string {
  return value.replace(/\\/g, "/").replace(/^\.\/+/, "").trim().toLowerCase();
}

function stripExtension(value: string): string {
  return value.replace(/\.[^.]+$/i, "");
}

function findBraceArgument(source: string, startIndex: number): { value: string; endIndex: number } | null {
  let index = startIndex;
  while (index < source.length && /\s/.test(source[index] ?? "")) {
    index += 1;
  }
  if (source[index] !== "{") {
    return null;
  }
  let depth = 0;
  let value = "";
  for (let cursor = index; cursor < source.length; cursor += 1) {
    const character = source[cursor] ?? "";
    if (character === "{") {
      depth += 1;
      if (depth > 1) {
        value += character;
      }
      continue;
    }
    if (character === "}") {
      depth -= 1;
      if (depth === 0) {
        return { value, endIndex: cursor + 1 };
      }
      value += character;
      continue;
    }
    if (depth >= 1) {
      value += character;
    }
  }
  return null;
}

function skipOptionalBracketArgument(source: string, startIndex: number): number {
  let index = startIndex;
  while (index < source.length && /\s/.test(source[index] ?? "")) {
    index += 1;
  }
  if (source[index] !== "[") {
    return index;
  }
  let depth = 0;
  for (let cursor = index; cursor < source.length; cursor += 1) {
    const character = source[cursor] ?? "";
    if (character === "[") {
      depth += 1;
      continue;
    }
    if (character === "]") {
      depth -= 1;
      if (depth === 0) {
        return cursor + 1;
      }
    }
  }
  return index;
}

function extractFigureBlocks(tex: string): string[] {
  const blocks: string[] = [];
  const pattern = /\\begin\{figure\*?\}([\s\S]*?)\\end\{figure\*?\}/g;
  let match: RegExpExecArray | null;
  while ((match = pattern.exec(tex)) !== null) {
    blocks.push(match[0]);
  }
  return blocks;
}

function extractIncludeGraphicsReferences(block: string): string[] {
  const references: string[] = [];
  const pattern = /\\includegraphics\b/g;
  let match: RegExpExecArray | null;
  while ((match = pattern.exec(block)) !== null) {
    let cursor = match.index + match[0].length;
    cursor = skipOptionalBracketArgument(block, cursor);
    const argument = findBraceArgument(block, cursor);
    if (!argument) {
      continue;
    }
    const reference = compactWhitespace(argument.value);
    if (reference) {
      references.push(reference);
    }
    pattern.lastIndex = argument.endIndex;
  }
  return references;
}

function cleanLatexToPlainText(value: string): string {
  return compactWhitespace(
    value
      .replace(/\\label\{[^}]*\}/g, " ")
      .replace(/\\(?:cite|ref|eqref|pageref)\{[^}]*\}/g, " ")
      .replace(/\\[a-zA-Z]+\*?(?:\[[^\]]*\])?/g, " ")
      .replace(/[{}$]/g, " ")
      .replace(/~/g, " "),
  );
}

function extractCaption(block: string): string | undefined {
  const match = /\\caption\b/g.exec(block);
  if (!match) {
    return undefined;
  }
  let cursor = match.index + match[0].length;
  cursor = skipOptionalBracketArgument(block, cursor);
  const argument = findBraceArgument(block, cursor);
  if (!argument) {
    return undefined;
  }
  const cleaned = cleanLatexToPlainText(argument.value);
  return cleaned || undefined;
}

function extractLabel(block: string): string | undefined {
  const match = block.match(/\\label\{([^}]+)\}/);
  return match?.[1] ? compactWhitespace(match[1]) : undefined;
}

function resolveGraphicLocalPath(reference: string, assets: WorkflowLocalSourceAsset[]): string | undefined {
  const normalizedReference = normalizePathLike(reference);
  const normalizedReferenceBase = stripExtension(path.basename(normalizedReference));

  const graphicAssets = assets.filter(
    (asset) => asset.status === "downloaded" && asset.localPath && ["image", "pdf"].includes(asset.assetType),
  );

  const exact = graphicAssets.find((asset) => normalizePathLike(asset.localPath ?? "").endsWith(normalizedReference));
  if (exact?.localPath) {
    return exact.localPath;
  }

  const baseMatch = graphicAssets.find((asset) => {
    const localBase = stripExtension(path.basename(normalizePathLike(asset.localPath ?? "")));
    return localBase === normalizedReferenceBase;
  });
  return baseMatch?.localPath;
}

export async function buildWorkflowTexGraphicsManifest({
  dataDirectory,
  assets,
}: BuildWorkflowTexGraphicsManifestOptions): Promise<WorkflowTexGraphicsManifest> {
  const warnings: string[] = [];
  const entries: WorkflowTexGraphicEntry[] = [];
  const texAssets = assets.filter(
    (asset) => asset.status === "downloaded" && asset.localPath && asset.localPath.toLowerCase().endsWith(".tex"),
  );

  for (const texAsset of texAssets) {
    const absoluteTexPath = path.join(dataDirectory, texAsset.localPath ?? "");
    let source = "";
    try {
      source = await fs.readFile(absoluteTexPath, "utf8");
    } catch (error) {
      warnings.push(
        `Could not read TeX source ${texAsset.localPath} (${error instanceof Error ? compactWhitespace(error.message) : "unknown error"}).`,
      );
      continue;
    }

    let figureCounter = 0;
    for (const block of extractFigureBlocks(source)) {
      figureCounter += 1;
      const references = extractIncludeGraphicsReferences(block);
      const caption = extractCaption(block);
      const label = extractLabel(block);
      const figureNumber = figureCounter;
      const figureReferenceLabel = `FIG. ${figureNumber}`;
      for (const reference of references) {
        const resolvedLocalPath = resolveGraphicLocalPath(reference, assets);
        entries.push({
          texSourcePath: texAsset.localPath ?? "",
          graphicReference: reference,
          resolvedLocalPath,
          label,
          caption,
          figureNumber,
          figureReferenceLabel,
          note: resolvedLocalPath
            ? "Resolved TeX figure reference to a local uploaded graphics asset."
            : "TeX figure reference could not yet be resolved to a local uploaded graphics asset.",
        });
      }
    }
  }

  const resolvedCount = entries.filter((entry) => entry.resolvedLocalPath).length;
  const summary = entries.length
    ? `Parsed ${entries.length} TeX figure reference${entries.length === 1 ? "" : "s"} from ${texAssets.length} TeX source file${texAssets.length === 1 ? "" : "s"} and resolved ${resolvedCount}.`
    : "No TeX figure references were parsed from local uploaded TeX source files.";

  return {
    summary,
    warnings,
    entries,
  };
}
