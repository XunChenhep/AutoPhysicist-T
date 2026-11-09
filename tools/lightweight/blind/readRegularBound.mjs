// FD-bound acquisition for explicit opaque references. This establishes neither
// permission nor a verdict: callers retain fresh named checks and all SHA/end guards.
import { constants, promises as fs } from 'node:fs';
import { ensure } from './common.mjs';

export async function readRegularBound(file, before) {
  // Snapshot only this invocation's original BigInt stat values before await.
  // These are an expected identity, not an independently established permission.
  const { dev, ino, mode, nlink, size, birthtimeNs, mtimeNs, ctimeNs } = before ?? {};
  ensure(typeof dev === 'bigint' && typeof ino === 'bigint' && typeof mode === 'bigint' && typeof nlink === 'bigint'
    && typeof size === 'bigint' && typeof birthtimeNs === 'bigint' && typeof mtimeNs === 'bigint' && typeof ctimeNs === 'bigint', 'FD_BEFORE_REQUIRED',
    'The caller must supply its fresh named BigInt before-stat.');
  const handle = await fs.open(file, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0));
  try {
    const actual = await handle.stat({ bigint: true });
    ensure(actual.isFile() && actual.nlink === 1n, 'UNSAFE_FILE', `Expected a single-link regular file: ${file}`);
    ensure(actual.dev === dev && actual.ino === ino && actual.mode === mode && actual.nlink === nlink
      && actual.size === size && actual.birthtimeNs === birthtimeNs && actual.mtimeNs === mtimeNs && actual.ctimeNs === ctimeNs, 'FD_PIN_CHANGED',
      'The opened file differs from the caller\'s named before-stat.');
    return await handle.readFile();
  } finally {
    await handle.close();
  }
}

// This cutpoint keeps the original *named* symbolic-link check even on Windows
// where O_NOFOLLOW may be absent. It replaces neither ancestor checks nor the
// caller's named after-stat: the FD identity and the pathname have distinct jobs.
export async function readRegularSnapshot(file) {
  const before = await fs.lstat(file, { bigint: true });
  ensure(before.isFile() && !before.isSymbolicLink() && before.nlink === 1n, 'UNSAFE_FILE',
    `Expected a single-link regular file: ${file}`);
  const raw = await readRegularBound(file, before);
  return { raw, before };
}
