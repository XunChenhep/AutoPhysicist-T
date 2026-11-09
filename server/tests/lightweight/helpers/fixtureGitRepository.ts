// A git repository of fixture files in a temporary directory (M11b attempt 4 preparation review, chunk 3, finding idx 6), for the tests that
// run git, or a copy of the harness that runs it, without touching the repository under test:
//   - commits are made with plumbing (write-tree, commit-tree, update-ref), so no hook runs;
//   - git reads neither the user's nor the system's configuration (GIT_CONFIG_GLOBAL is an empty file beside the repository,
//     GIT_CONFIG_NOSYSTEM), and the variables that would point it at another repository are removed; GIT_CEILING_DIRECTORIES stops it from
//     looking above the fixture's parent directory;
//   - core.autocrlf is false in the repository's own configuration, so the bytes written are the bytes committed.
import { spawnSync } from "node:child_process";
import { promises as fs } from "node:fs";
import path from "node:path";

export interface GitResult { status: number | null; stdout: string; stderr: string }

export interface FixtureGitRepository {
  /** The repository's directory (its work tree). */
  dir: string;
  /** The environment the fixture's git commands run with (for a command line of the procedure run as written). */
  env: NodeJS.ProcessEnv;
  /** git with these arguments in the repository (git -C dir ...); never throws. */
  git(args: string[]): GitResult;
  /** git -C dir ... that must succeed; its standard output, trimmed. */
  ok(args: string[]): string;
  /** Writes a work-tree file (path with forward slashes, relative to dir), making its directories. */
  write(file: string, text: string): Promise<void>;
  /** git add -- files. */
  add(...files: string[]): void;
  /** A commit of the index on top of HEAD (if any), HEAD moved to it; its sha. */
  commit(message: string): string;
}

const REDIRECTING = ["GIT_DIR", "GIT_WORK_TREE", "GIT_INDEX_FILE", "GIT_OBJECT_DIRECTORY", "GIT_ALTERNATE_OBJECT_DIRECTORIES", "GIT_COMMON_DIR", "GIT_NAMESPACE", "GIT_CONFIG", "GIT_CONFIG_PARAMETERS", "GIT_CONFIG_COUNT"];

/** A new, empty repository at dir (which must not exist yet; its parent is made). */
export async function fixtureGitRepository(dir: string): Promise<FixtureGitRepository> {
  const parent = path.dirname(dir);
  await fs.mkdir(parent, { recursive: true });
  const globalConfig = path.join(parent, `${path.basename(dir)}.global.gitconfig`);
  await fs.writeFile(globalConfig, "", { flag: "wx" });
  const env: NodeJS.ProcessEnv = { ...process.env };
  for (const name of REDIRECTING) delete env[name];
  Object.assign(env, { GIT_CONFIG_GLOBAL: globalConfig, GIT_CONFIG_NOSYSTEM: "1", GIT_CEILING_DIRECTORIES: parent, GIT_TERMINAL_PROMPT: "0",
    GIT_AUTHOR_NAME: "fixture", GIT_AUTHOR_EMAIL: "fixture@example.invalid", GIT_COMMITTER_NAME: "fixture", GIT_COMMITTER_EMAIL: "fixture@example.invalid",
    GIT_AUTHOR_DATE: "2026-10-01T00:00:00Z", GIT_COMMITTER_DATE: "2026-10-01T00:00:00Z" });
  const run = (args: string[]): GitResult => {
    const result = spawnSync("git", args, { encoding: "utf8", env, windowsHide: true });
    if (result.error) throw result.error;
    return { status: result.status, stdout: result.stdout, stderr: result.stderr };
  };
  const created = run(["init", "-q", dir]);
  if (created.status !== 0) throw new Error(`git init ${dir}: ${created.stderr}`);
  const git = (args: string[]) => run(["-C", dir, ...args]);
  const ok = (args: string[]) => {
    const result = git(args);
    if (result.status !== 0) throw new Error(`git ${args.join(" ")} (exit ${result.status}): ${result.stderr}`);
    return result.stdout.trim();
  };
  ok(["config", "core.autocrlf", "false"]);
  return {
    dir, env, git, ok,
    async write(file, text) {
      const full = path.join(dir, ...file.split("/"));
      await fs.mkdir(path.dirname(full), { recursive: true });
      await fs.writeFile(full, text);
    },
    add(...files) { ok(["add", "--", ...files]); },
    commit(message) {
      const tree = ok(["write-tree"]);
      const head = git(["rev-parse", "-q", "--verify", "HEAD"]);
      const sha = ok(["commit-tree", tree, ...(head.status === 0 ? ["-p", head.stdout.trim()] : []), "-m", message]);
      ok(["update-ref", "HEAD", sha]);
      return sha;
    },
  };
}
