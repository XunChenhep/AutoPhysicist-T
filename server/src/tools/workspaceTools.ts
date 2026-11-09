import { lstat, mkdir, readdir, readFile, realpath, stat } from "node:fs/promises";
import path from "node:path";
import type { ToolCall, ToolResult, ToolRunContext } from "../types.js";
import type { StorageService } from "../services/storage.js";

const SENSITIVE_DIRECTORY_NAMES = new Set([
  "app-data",
  ".aws",
  ".azure",
  ".codex",
  ".credentials",
  ".docker",
  ".git",
  ".gnupg",
  ".kube",
  ".secrets",
  ".ssh",
  "credential",
  "credentials",
  "secret",
  "secrets",
]);

const SENSITIVE_FILE_NAMES = new Set([
  ".netrc",
  ".npmrc",
  ".pypirc",
  "_netrc",
  "auth.json",
  "client-secret.json",
  "client-secrets.json",
  "credentials",
  "credentials.json",
  "id_dsa",
  "id_ecdsa",
  "id_ed25519",
  "id_rsa",
  "oauth.json",
  "token.json",
  "tokens.json",
]);

const SENSITIVE_FILE_EXTENSIONS = new Set([
  ".jks",
  ".key",
  ".keystore",
  ".p12",
  ".pem",
  ".pfx",
]);

const SAFE_ENV_TEMPLATE_NAMES = new Set([".env.example", ".env.sample", ".env.template"]);
const TERMINAL_OPT_IN_ENV = "AP_ALLOW_UNSANDBOXED_MODEL_TERMINAL";

function isOutsideRoot(relativePath: string): boolean {
  return (
    relativePath === ".." ||
    relativePath.startsWith(`..${path.sep}`) ||
    path.isAbsolute(relativePath)
  );
}

function assertPathIsNotSensitive(relativePath: string): void {
  if (!relativePath) {
    return;
  }

  const rawParts = relativePath.split(path.sep).filter(Boolean);
  // This function only receives paths relative to an already-resolved root, so a
  // drive-letter colon is never present. Any colon here is an NTFS alternate-data-
  // stream selector (or an equally non-portable alias) and must fail closed.
  if (rawParts.some((part) => part.includes(":"))) {
    throw new Error("NTFS alternate data stream paths are not allowed.");
  }

  const parts = rawParts.map((part) => part.toLowerCase());
  if (parts.some((part) => SENSITIVE_DIRECTORY_NAMES.has(part))) {
    throw new Error("Access to sensitive workspace paths is not allowed.");
  }

  const isCredentialLikePart = (part: string): boolean => {
    const isEnvironmentFile =
      (part === ".env" || part.startsWith(".env.")) && !SAFE_ENV_TEMPLATE_NAMES.has(part);
    const isCredentialJson =
      ((part.startsWith("client-secret") || part.startsWith("service-account")) &&
        part.endsWith(".json"));
    return (
      isEnvironmentFile ||
      isCredentialJson ||
      SENSITIVE_FILE_NAMES.has(part) ||
      SENSITIVE_FILE_EXTENSIONS.has(path.extname(part))
    );
  };
  if (parts.some(isCredentialLikePart)) {
    throw new Error("Access to credential-like workspace files is not allowed.");
  }
}

function isMissingPathError(error: unknown): boolean {
  const code = (error as NodeJS.ErrnoException | undefined)?.code;
  return code === "ENOENT" || code === "ENOTDIR";
}

async function findNearestExistingPath(absolutePath: string, rootPath: string): Promise<string> {
  let candidate = absolutePath;
  while (true) {
    try {
      await lstat(candidate);
      return candidate;
    } catch (error) {
      if (!isMissingPathError(error)) {
        throw error;
      }
    }

    if (candidate === rootPath) {
      return rootPath;
    }
    const parent = path.dirname(candidate);
    if (parent === candidate) {
      throw new Error("Could not resolve the active workspace root.");
    }
    candidate = parent;
  }
}

async function ensureAllowedWorkspacePath(
  workspacePath: string,
  requestedPath: string,
  options: { mustExist: boolean },
): Promise<string> {
  const normalizedWorkspace = path.resolve(workspacePath);
  const absolutePath = path.resolve(normalizedWorkspace, requestedPath);
  const lexicalRelative = path.relative(normalizedWorkspace, absolutePath);
  if (isOutsideRoot(lexicalRelative)) {
    throw new Error("Path escapes the active workspace.");
  }
  assertPathIsNotSensitive(lexicalRelative);

  const canonicalWorkspace = await realpath(normalizedWorkspace);

  let canonicalTarget: string;
  if (options.mustExist) {
    canonicalTarget = await realpath(absolutePath);
  } else {
    const existingAncestor = await findNearestExistingPath(absolutePath, normalizedWorkspace);
    const canonicalAncestor = await realpath(existingAncestor);
    canonicalTarget = path.resolve(canonicalAncestor, path.relative(existingAncestor, absolutePath));
  }

  const canonicalRelative = path.relative(canonicalWorkspace, canonicalTarget);
  if (isOutsideRoot(canonicalRelative)) {
    throw new Error("Path escapes the active workspace through a filesystem link.");
  }
  assertPathIsNotSensitive(canonicalRelative);
  return absolutePath;
}

async function walkDirectory(root: string, base = ""): Promise<string[]> {
  const directory = await ensureAllowedWorkspacePath(root, base || ".", { mustExist: false });
  let entries;
  try {
    entries = await readdir(directory, { withFileTypes: true });
  } catch {
    return [];
  }
  const files: string[] = [];

  for (const entry of entries) {
    const relative = path.join(base, entry.name);
    if (entry.name === "node_modules" || entry.name === "dist") {
      continue;
    }
    try {
      assertPathIsNotSensitive(relative);
    } catch {
      continue;
    }

    if (entry.isSymbolicLink()) {
      try {
        const linkedPath = await ensureAllowedWorkspacePath(root, relative, { mustExist: true });
        const linkedStats = await stat(linkedPath);
        if (!linkedStats.isDirectory()) {
          files.push(relative.replaceAll("\\", "/"));
        }
      } catch {
        // Escaping, broken, and sensitive links are deliberately invisible.
      }
    } else if (entry.isDirectory()) {
      files.push(...(await walkDirectory(root, relative)));
    } else {
      files.push(relative.replaceAll("\\", "/"));
    }
  }

  return files;
}

function stringifyToolResult(result: unknown): string {
  return JSON.stringify(result, null, 2);
}

async function readOptionalText(filePath: string): Promise<string | undefined> {
  try {
    return await readFile(filePath, "utf8");
  } catch {
    return undefined;
  }
}

async function resolveOverlayPath(
  sandboxPath: string | undefined,
  relativePath: string,
): Promise<string | undefined> {
  if (!sandboxPath) {
    return undefined;
  }
  return ensureAllowedWorkspacePath(sandboxPath, relativePath, { mustExist: false });
}

async function resolveReadablePath(
  workspacePath: string,
  sandboxPath: string | undefined,
  relativePath: string,
): Promise<{ absolutePath: string; content: string }> {
  const overlayPath = await resolveOverlayPath(sandboxPath, relativePath);
  if (overlayPath) {
    const overlayContent = await readOptionalText(overlayPath);
    if (typeof overlayContent === "string") {
      return { absolutePath: overlayPath, content: overlayContent };
    }
  }

  const sourcePath = await ensureAllowedWorkspacePath(workspacePath, relativePath, { mustExist: true });
  return {
    absolutePath: sourcePath,
    content: await readFile(sourcePath, "utf8"),
  };
}

async function listWorkspaceFiles(
  workspacePath: string,
  sandboxPath: string | undefined,
  directory: string,
): Promise<string[]> {
  const baseDirectory = directory === "." ? "" : directory;
  const baseFiles = await walkDirectory(workspacePath, baseDirectory);
  if (!sandboxPath) {
    return baseFiles;
  }
  const overlayFiles = await walkDirectory(sandboxPath, baseDirectory);
  return [...new Set([...baseFiles, ...overlayFiles])].sort((left, right) => left.localeCompare(right));
}

export async function runWorkspaceTool(
  storage: StorageService,
  context: ToolRunContext,
  toolCall: ToolCall
): Promise<ToolResult> {
  const workspacePath = path.resolve(context.workspacePath);
  const documents = context.documents ?? [];

  switch (toolCall.tool) {
    case "list_documents": {
      return {
        tool: "list_documents",
        ok: true,
        summary: stringifyToolResult({
          tool: "list_documents",
          ok: true,
          documents: documents.map((document) => ({
            id: document.id,
            name: document.name,
            fileType: document.fileType,
            pageCount: document.pageCount,
            rowCount: document.rowCount,
            columnNames: document.columnNames,
            charCount: document.charCount,
            uploadedAt: document.uploadedAt,
            excerpt: document.excerpt,
          })),
          summary:
            documents.length > 0
              ? `Listed ${documents.length} uploaded source file(s).`
              : "No uploaded source files are attached to this session.",
        }),
      };
    }

    case "read_document": {
      const documentId = String(toolCall.args.documentId ?? "").trim();
      if (!documentId) {
        throw new Error("read_document requires a documentId.");
      }
      const start = typeof toolCall.args.start === "number" ? toolCall.args.start : Number(toolCall.args.start ?? 0);
      const maxChars =
        typeof toolCall.args.maxChars === "number"
          ? toolCall.args.maxChars
          : Number(toolCall.args.maxChars ?? 6000);
      const chunk = await storage.readDocumentChunk(documents, documentId, start, maxChars);

      return {
        tool: "read_document",
        ok: true,
        summary: stringifyToolResult({
          tool: "read_document",
          ok: true,
          documentId: chunk.document.id,
          name: chunk.document.name,
          start: chunk.start,
          end: chunk.end,
          totalChars: chunk.totalChars,
          text: chunk.text,
          summary: `Read ${chunk.document.name} chars ${chunk.start}-${chunk.end} of ${chunk.totalChars}.`,
        }),
      };
    }

    case "search_documents": {
      const query = String(toolCall.args.query ?? "").trim();
      const documentId =
        typeof toolCall.args.documentId === "string" && toolCall.args.documentId.trim()
          ? toolCall.args.documentId.trim()
          : undefined;
      if (!query) {
        throw new Error("search_documents requires a query.");
      }

      const matches = await storage.searchDocuments(documents, query, documentId);
      return {
        tool: "search_documents",
        ok: true,
        summary: stringifyToolResult({
          tool: "search_documents",
          ok: true,
          query,
          matches: matches.map((match) => ({
            documentId: match.document.id,
            name: match.document.name,
            start: match.start,
            end: match.end,
            snippet: match.snippet,
          })),
          summary:
            matches.length > 0
              ? `Found ${matches.length} PDF text matches for "${query}".`
              : `No PDF text matches found for "${query}".`,
        }),
      };
    }

    case "list_files": {
      const directory = typeof toolCall.args.dir === "string" ? toolCall.args.dir : ".";
      await ensureAllowedWorkspacePath(workspacePath, directory, { mustExist: false });
      if (context.sandboxPath) {
        await ensureAllowedWorkspacePath(context.sandboxPath, directory, { mustExist: false });
      }
      const files = await listWorkspaceFiles(workspacePath, context.sandboxPath, directory);
      return {
        tool: "list_files",
        ok: true,
        summary: stringifyToolResult({
          tool: "list_files",
          ok: true,
          summary: files.slice(0, 200).join("\n") || "[no files found]"
        })
      };
    }

    case "read_file": {
      const relativePath = String(toolCall.args.path ?? "");
      const { content } = await resolveReadablePath(workspacePath, context.sandboxPath, relativePath);
      return {
        tool: "read_file",
        ok: true,
        summary: stringifyToolResult({
          tool: "read_file",
          ok: true,
          summary: `Read ${relativePath}\n\n${content.slice(0, 20000)}`
        })
      };
    }

    case "search_files": {
      const query = String(toolCall.args.query ?? "").trim();
      if (!query) {
        throw new Error("search_files requires a query.");
      }
      const files = await listWorkspaceFiles(workspacePath, context.sandboxPath, ".");
      const matches: Array<{ path: string; snippet: string }> = [];

      for (const relativePath of files) {
        if (matches.length >= 30) {
          break;
        }
        try {
          const { absolutePath, content } = await resolveReadablePath(
            workspacePath,
            context.sandboxPath,
            relativePath,
          );
          const fileStats = await stat(absolutePath);
          if (fileStats.size > 200_000) {
            continue;
          }
          const index = content.toLowerCase().indexOf(query.toLowerCase());
          if (index >= 0) {
            const snippet = content.slice(Math.max(index - 120, 0), index + 240);
            matches.push({ path: relativePath, snippet });
          }
        } catch {
          continue;
        }
      }

      return {
        tool: "search_files",
        ok: true,
        summary: stringifyToolResult({
          tool: "search_files",
          ok: true,
          summary:
            matches.map((match) => `${match.path}\n${match.snippet}`).join("\n\n---\n\n") ||
            "[no matches found]"
        })
      };
    }

    case "write_file": {
      const relativePath = String(toolCall.args.path ?? "");
      const content = String(toolCall.args.content ?? "");
      const rationale =
        typeof toolCall.args.rationale === "string" ? toolCall.args.rationale : "Model requested a write.";
      const destinationRoot = context.sandboxPath ?? workspacePath;
      const absolutePath = await ensureAllowedWorkspacePath(destinationRoot, relativePath, { mustExist: false });
      const baseAbsolutePath = await ensureAllowedWorkspacePath(workspacePath, relativePath, { mustExist: false });
      const existingOverlayContent = context.sandboxPath ? await readOptionalText(absolutePath) : undefined;
      const existingBaseContent = await readOptionalText(baseAbsolutePath);
      const existingContent = existingOverlayContent ?? existingBaseContent;
      await mkdir(path.dirname(absolutePath), { recursive: true });

      const proposal = await storage.writeFileDirect(context.session, {
        absolutePath,
        relativePath,
        content,
        rationale,
        existingContent,
        fileExisted: typeof existingContent === "string",
      });

      return {
        tool: "write_file",
        ok: true,
        proposalId: proposal.id,
        summary: stringifyToolResult({
          tool: "write_file",
          ok: true,
          proposalId: proposal.id,
          summary: `Wrote ${relativePath} directly to disk and logged the change for review.`
        })
      };
    }

    case "run_terminal": {
      const terminalOptIn = ["1", "true", "yes", "on"].includes(
        String(process.env[TERMINAL_OPT_IN_ENV] ?? "").trim().toLowerCase(),
      );
      if (context.allowTerminal !== true || !terminalOptIn) {
        return {
          tool: "run_terminal",
          ok: false,
          summary: stringifyToolResult({
            tool: "run_terminal",
            ok: false,
            summary:
              context.allowTerminal !== true
                ? "run_terminal is disabled for this tool context."
                : `run_terminal is disabled by default. An operator must explicitly set ${TERMINAL_OPT_IN_ENV}=true to permit unsandboxed model commands.`,
          }),
        };
      }
      const command = String(toolCall.args.command ?? "").trim();
      if (!command) {
        throw new Error("run_terminal requires a command.");
      }

      const requestedCwd =
        typeof toolCall.args.cwd === "string" && toolCall.args.cwd.trim() ? toolCall.args.cwd.trim() : ".";
      const absoluteCwd = await ensureAllowedWorkspacePath(workspacePath, requestedCwd, { mustExist: true });
      const rationale =
        typeof toolCall.args.rationale === "string" ? toolCall.args.rationale : "Model requested a terminal command.";
      const proposal = await storage.runCommandDirect(context.session, workspacePath, {
        command,
        relativeCwd: requestedCwd.replaceAll("\\", "/"),
        absoluteCwd,
        rationale,
      });

      return {
        tool: "run_terminal",
        ok: proposal.exitCode === 0,
        proposalId: proposal.id,
        summary: stringifyToolResult({
          tool: "run_terminal",
          ok: proposal.exitCode === 0,
          proposalId: proposal.id,
          exitCode: proposal.exitCode,
          resolvedCommand: proposal.resolvedCommand,
          summary:
            proposal.exitCode === 0
              ? `Executed command directly in ${proposal.relativeCwd}. Inspect command history for stdout/stderr.`
              : `Executed command directly in ${proposal.relativeCwd}, but it reported an error. Inspect command history for details.`,
        }),
      };
    }
  }
}
