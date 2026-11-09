import { promises as fs } from 'node:fs';
import path from 'node:path';
import { proofReadWindow } from './proofReadWindow.mjs';

// Independent path observations only. Each invocation acquires every path
// again; no stat, canonical-path, byte or qualification fact is retained.
// The original bounded reader drains the fixed work list and reports its
// lowest leaf-to-root index failure, including when a later path fails first.
export async function plainPathBatch(file, { need, samePath, message }) {
  const entries = [];
  for (let at = path.resolve(file);;) {
    entries.push(at);
    const parent = path.dirname(at);
    if (parent === at) break;
    at = parent;
  }
  await proofReadWindow(entries, async at => {
    const stat = await fs.lstat(at);
    need(!stat.isSymbolicLink() && samePath(await fs.realpath(at), at), message);
  });
}
