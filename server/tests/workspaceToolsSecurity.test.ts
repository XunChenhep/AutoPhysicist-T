import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile as fsReadFile, rm, symlink, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import type { StorageService } from "../src/services/storage.js";
import { runWorkspaceTool } from "../src/tools/workspaceTools.js";
import type { ToolCall, ToolRunContext } from "../src/types.js";

const TERMINAL_OPT_IN_ENV = "AP_ALLOW_UNSANDBOXED_MODEL_TERMINAL";

interface StorageCalls {
  writes: Array<{ absolutePath: string; relativePath: string }>;
  commands: Array<{ absoluteCwd: string; relativeCwd: string; command: string }>;
}

function createStorageDouble(): { storage: StorageService; calls: StorageCalls } {
  const calls: StorageCalls = { writes: [], commands: [] };
  const storage = {
    async writeFileDirect(
      _session: unknown,
      payload: { absolutePath: string; relativePath: string },
    ) {
      calls.writes.push({
        absolutePath: payload.absolutePath,
        relativePath: payload.relativePath,
      });
      return { id: "write-proposal" };
    },
    async runCommandDirect(
      _session: unknown,
      _workspacePath: string,
      payload: { absoluteCwd: string; relativeCwd: string; command: string },
    ) {
      calls.commands.push({
        absoluteCwd: payload.absoluteCwd,
        relativeCwd: payload.relativeCwd,
        command: payload.command,
      });
      return {
        id: "command-proposal",
        exitCode: 0,
        relativeCwd: payload.relativeCwd,
        resolvedCommand: payload.command,
      };
    },
  } as unknown as StorageService;
  return { storage, calls };
}

function tool(toolName: ToolCall["tool"], args: Record<string, unknown>): ToolCall {
  return { type: "tool_call", tool: toolName, args };
}

function context(
  workspacePath: string,
  options: Pick<ToolRunContext, "sandboxPath" | "allowTerminal"> = {},
): ToolRunContext {
  return {
    workspacePath,
    session: {} as ToolRunContext["session"],
    ...options,
  };
}

async function createFixture(): Promise<{
  fixtureRoot: string;
  workspacePath: string;
  outsidePath: string;
}> {
  const fixtureRoot = await mkdtemp(path.join(os.tmpdir(), "autov2-workspace-security-"));
  const workspacePath = path.join(fixtureRoot, "workspace");
  const outsidePath = path.join(fixtureRoot, "outside");
  await mkdir(workspacePath, { recursive: true });
  await mkdir(outsidePath, { recursive: true });
  return { fixtureRoot, workspacePath, outsidePath };
}

test("normal research files remain readable while sensitive paths are hidden and rejected", async () => {
  const { fixtureRoot, workspacePath } = await createFixture();
  try {
    await mkdir(path.join(workspacePath, "notes"), { recursive: true });
    await mkdir(path.join(workspacePath, "..notes"), { recursive: true });
    await mkdir(path.join(workspacePath, "app-data"), { recursive: true });
    await writeFile(path.join(workspacePath, "notes", "result.txt"), "safe result", "utf8");
    await writeFile(path.join(workspacePath, "..notes", "result.txt"), "safe dotted result", "utf8");
    await writeFile(path.join(workspacePath, "app-data", "session.json"), "private session", "utf8");
    await writeFile(path.join(workspacePath, ".env"), "API_TOKEN=secret", "utf8");
    await writeFile(path.join(workspacePath, ".env.example"), "API_TOKEN=", "utf8");
    const { storage } = createStorageDouble();

    const safeRead = await runWorkspaceTool(
      storage,
      context(workspacePath),
      tool("read_file", { path: "notes/result.txt" }),
    );
    assert.match(safeRead.summary, /safe result/);

    const dottedRead = await runWorkspaceTool(
      storage,
      context(workspacePath),
      tool("read_file", { path: "..notes/result.txt" }),
    );
    assert.match(dottedRead.summary, /safe dotted result/);

    const listing = await runWorkspaceTool(
      storage,
      context(workspacePath),
      tool("list_files", { dir: "." }),
    );
    const listedFiles = String((JSON.parse(listing.summary) as { summary: string }).summary);
    assert.match(listedFiles, /notes\/result\.txt/);
    assert.match(listedFiles, /\.env\.example/);
    assert.doesNotMatch(listedFiles, /app-data/);
    assert.doesNotMatch(listedFiles, /(^|\n)\.env($|\n)/);

    await assert.rejects(
      runWorkspaceTool(storage, context(workspacePath), tool("read_file", { path: "app-data/session.json" })),
      /sensitive workspace paths/,
    );
    await assert.rejects(
      runWorkspaceTool(storage, context(workspacePath), tool("read_file", { path: ".env" })),
      /credential-like workspace files/,
    );
    await assert.rejects(
      runWorkspaceTool(storage, context(workspacePath), tool("write_file", {
        path: "credentials.json",
        content: "{}",
      })),
      /credential-like workspace files/,
    );
    await assert.rejects(
      runWorkspaceTool(storage, context(workspacePath), tool("read_file", { path: ".env::$DATA" })),
      /alternate data stream paths/,
    );
  } finally {
    await rm(fixtureRoot, { recursive: true, force: true });
  }
});

test("Windows NTFS stream aliases cannot read or overwrite real workspace files", {
  skip: process.platform !== "win32",
}, async () => {
  const { fixtureRoot, workspacePath } = await createFixture();
  try {
    const environmentPath = path.join(workspacePath, ".env");
    const notesPath = path.join(workspacePath, "notes.txt");
    await writeFile(environmentPath, "API_TOKEN=real-secret", "utf8");
    await writeFile(notesPath, "safe notes", "utf8");
    // Prove these aliases are backed by the real filesystem before exercising the tool boundary.
    assert.equal(await fsReadFile(`${environmentPath}::$DATA`, "utf8"), "API_TOKEN=real-secret");
    assert.equal(await fsReadFile(`${notesPath}::$DATA`, "utf8"), "safe notes");
    const { storage, calls } = createStorageDouble();

    for (const alias of [".env::$DATA", "notes.txt::$DATA", "credentials.json:secret"]) {
      await assert.rejects(
        runWorkspaceTool(storage, context(workspacePath), tool("read_file", { path: alias })),
        /alternate data stream paths/,
      );
    }
    await assert.rejects(
      runWorkspaceTool(storage, context(workspacePath), tool("write_file", {
        path: ".env::$DATA",
        content: "API_TOKEN=overwritten",
      })),
      /alternate data stream paths/,
    );

    assert.equal(calls.writes.length, 0);
    assert.equal(await fsReadFile(environmentPath, "utf8"), "API_TOKEN=real-secret");
  } finally {
    await rm(fixtureRoot, { recursive: true, force: true });
  }
});

test("safe in-workspace links work while lexical and filesystem-link escapes are rejected", async () => {
  const { fixtureRoot, workspacePath, outsidePath } = await createFixture();
  try {
    await writeFile(path.join(outsidePath, "secret.txt"), "outside secret", "utf8");
    const safeTarget = path.join(workspacePath, "safe-target");
    await mkdir(safeTarget, { recursive: true });
    await writeFile(path.join(safeTarget, "result.txt"), "linked safe result", "utf8");
    const linkType = process.platform === "win32" ? "junction" : "dir";
    await symlink(safeTarget, path.join(workspacePath, "safe-link"), linkType);
    await symlink(outsidePath, path.join(workspacePath, "escape"), linkType);
    const { storage, calls } = createStorageDouble();

    const safeLinkedRead = await runWorkspaceTool(
      storage,
      context(workspacePath),
      tool("read_file", { path: "safe-link/result.txt" }),
    );
    assert.match(safeLinkedRead.summary, /linked safe result/);

    await assert.rejects(
      runWorkspaceTool(storage, context(workspacePath), tool("read_file", { path: "../outside/secret.txt" })),
      /escapes the active workspace/,
    );
    await assert.rejects(
      runWorkspaceTool(storage, context(workspacePath), tool("read_file", { path: "escape/secret.txt" })),
      /escapes the active workspace through a filesystem link/,
    );
    await assert.rejects(
      runWorkspaceTool(storage, context(workspacePath), tool("write_file", {
        path: "escape/new-secret.txt",
        content: "should not escape",
      })),
      /escapes the active workspace through a filesystem link/,
    );
    assert.equal(calls.writes.length, 0);
  } finally {
    await rm(fixtureRoot, { recursive: true, force: true });
  }
});

test("an explicitly selected sandbox remains usable even when it is stored below app-data", async () => {
  const { fixtureRoot, workspacePath } = await createFixture();
  try {
    const sandboxPath = path.join(workspacePath, "app-data", "sandboxes", "agent-1");
    await mkdir(path.join(sandboxPath, "notes"), { recursive: true });
    await writeFile(path.join(sandboxPath, "notes", "draft.txt"), "overlay draft", "utf8");
    const { storage, calls } = createStorageDouble();

    const read = await runWorkspaceTool(
      storage,
      context(workspacePath, { sandboxPath }),
      tool("read_file", { path: "notes/draft.txt" }),
    );
    assert.match(read.summary, /overlay draft/);

    await runWorkspaceTool(
      storage,
      context(workspacePath, { sandboxPath }),
      tool("write_file", { path: "notes/new-draft.txt", content: "new draft" }),
    );
    assert.equal(calls.writes.length, 1);
    assert.equal(calls.writes[0]?.absolutePath, path.join(sandboxPath, "notes", "new-draft.txt"));
  } finally {
    await rm(fixtureRoot, { recursive: true, force: true });
  }
});

test("model terminal commands require both context permission and an explicit unsandboxed opt-in", async () => {
  const { fixtureRoot, workspacePath, outsidePath } = await createFixture();
  const previousOptIn = process.env[TERMINAL_OPT_IN_ENV];
  try {
    const { storage, calls } = createStorageDouble();
    delete process.env[TERMINAL_OPT_IN_ENV];

    const disabledByDefault = await runWorkspaceTool(
      storage,
      context(workspacePath, { allowTerminal: true }),
      tool("run_terminal", { command: "npm test", cwd: "." }),
    );
    assert.equal(disabledByDefault.ok, false);
    assert.match(disabledByDefault.summary, new RegExp(TERMINAL_OPT_IN_ENV));
    assert.equal(calls.commands.length, 0);

    process.env[TERMINAL_OPT_IN_ENV] = "true";
    const disabledByContext = await runWorkspaceTool(
      storage,
      context(workspacePath, { allowTerminal: false }),
      tool("run_terminal", { command: "npm test", cwd: "." }),
    );
    assert.equal(disabledByContext.ok, false);
    assert.equal(calls.commands.length, 0);

    const enabled = await runWorkspaceTool(
      storage,
      context(workspacePath, { allowTerminal: true }),
      tool("run_terminal", { command: "npm test", cwd: "." }),
    );
    assert.equal(enabled.ok, true);
    assert.equal(calls.commands.length, 1);
    assert.equal(calls.commands[0]?.absoluteCwd, workspacePath);

    const linkType = process.platform === "win32" ? "junction" : "dir";
    await symlink(outsidePath, path.join(workspacePath, "terminal-escape"), linkType);
    await assert.rejects(
      runWorkspaceTool(
        storage,
        context(workspacePath, { allowTerminal: true }),
        tool("run_terminal", { command: "npm test", cwd: "terminal-escape" }),
      ),
      /escapes the active workspace through a filesystem link/,
    );
    assert.equal(calls.commands.length, 1);
  } finally {
    if (previousOptIn === undefined) {
      delete process.env[TERMINAL_OPT_IN_ENV];
    } else {
      process.env[TERMINAL_OPT_IN_ENV] = previousOptIn;
    }
    await rm(fixtureRoot, { recursive: true, force: true });
  }
});
