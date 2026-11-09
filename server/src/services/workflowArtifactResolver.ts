import path from "node:path";

function uniqueResolvedPaths(values: string[]): string[] {
  const seen = new Set<string>();
  const result: string[] = [];
  for (const value of values) {
    if (!value) {
      continue;
    }
    const resolved = path.resolve(value);
    const key = process.platform === "win32" ? resolved.toLowerCase() : resolved;
    if (!seen.has(key)) {
      seen.add(key);
      result.push(resolved);
    }
  }
  return result;
}

export function extractWorkflowArtifactTail(filePath: string): string | undefined {
  const normalized = filePath.replace(/\\/g, "/");
  return normalized.match(/(?:^|\/)(autophysicist-output\/.+)$/i)?.[1];
}

function extractSessionScopedWorkflowArtifactTail(filePath: string): string | undefined {
  const normalized = filePath.replace(/\\/g, "/").replace(/^\.\//, "");
  return normalized.match(
    /^([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\/.+)$/i,
  )?.[1];
}

/**
 * Build every plausible location for a stored workflow artifact without
 * assuming that the current process directory is the directory that created
 * it. The original absolute path remains first-class; an
 * autophysicist-output tail is also re-rooted beneath every supplied workspace.
 */
export function buildWorkflowArtifactReadCandidates(
  filePath: string | undefined,
  workspaceRoots: Array<string | undefined>,
): string[] {
  const trimmed = String(filePath ?? "").trim();
  if (!trimmed) {
    return [];
  }

  const roots = uniqueResolvedPaths(
    workspaceRoots
      .filter((entry): entry is string => Boolean(entry?.trim()))
      .map((entry) => entry.trim()),
  );
  const candidates: string[] = [];

  // Keep the recorded absolute location. It may still be valid even when the
  // configured workspace has changed since the artifact was written.
  if (path.isAbsolute(trimmed)) {
    candidates.push(path.resolve(trimmed));
  }

  const artifactTail = extractWorkflowArtifactTail(trimmed);
  if (artifactTail) {
    for (const root of roots) {
      candidates.push(path.resolve(root, artifactTail));
    }
  } else if (!path.isAbsolute(trimmed)) {
    const normalizedRelative = trimmed.replace(/^[/\\]+/, "");
    const sessionScopedTail = extractSessionScopedWorkflowArtifactTail(normalizedRelative);
    if (sessionScopedTail) {
      for (const root of roots) {
        candidates.push(path.resolve(root, "autophysicist-output", sessionScopedTail));
      }
    }
    for (const root of roots) {
      candidates.push(path.resolve(root, normalizedRelative));
    }
  }

  return uniqueResolvedPaths(candidates);
}
