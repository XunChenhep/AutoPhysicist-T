import { readFile, writeFile, mkdir } from 'node:fs/promises';
import path from 'node:path';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';

const root = path.resolve(process.argv[2] ?? '');
const stageId = process.argv[3];
const upgradeLabel = process.argv[4];
if (upgradeLabel !== undefined && !/^[a-z0-9-]{1,40}$/.test(upgradeLabel)) throw new Error('Invalid explicit renderer-upgrade label.');
if (!root.startsWith(path.resolve('output/research-validation') + path.sep)) throw new Error('Expected scoped run directory.');
if (!['source_resolution_digest', 'source_formula_ledger'].includes(stageId)) throw new Error('Unsupported accepted presentation.');
const { sessionId } = JSON.parse(await readFile(path.join(root, 'session-binding.json'), 'utf8'));
if (!/^v4-[A-Za-z0-9-]+$/.test(sessionId)) throw new Error('Invalid session.');
const base = `http://127.0.0.1:5174/api/v4/sessions/${sessionId}`;
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
async function json(url, body) {
  const response = await fetch(url, { method: body ? 'POST' : 'GET', headers: body ? { 'Content-Type': 'application/json' } : {},
    body: body && JSON.stringify(body), signal: AbortSignal.timeout(180000) });
  const data = await response.json();
  if (!response.ok) throw new Error(`HTTP ${response.status}: ${JSON.stringify(data)}`);
  return data;
}
const before = await json(base);
assert.equal(before.stages[stageId].status, 'accepted');
const receipt = await json(`${base}/presentations/${stageId}`, { requestId: `validation-presentation:${stageId}${upgradeLabel ? `:${upgradeLabel}` : ''}`,
  ...(upgradeLabel ? { retry: true } : {}) });
const target = path.join(root, 'presentations', stageId, receipt.attemptId);
await mkdir(target, { recursive: true });
const files = [];
for (const kind of Object.keys(receipt.files)) {
  const response = await fetch(`${base}/presentations/${stageId}/${receipt.attemptId}/${kind}`, { signal: AbortSignal.timeout(15000) });
  if (!response.ok) throw new Error(`Presentation ${kind}: HTTP ${response.status}`);
  const bytes = Buffer.from(await response.arrayBuffer());
  const file = path.join(target, receipt.files[kind].name);
  assert.equal(sha(bytes), receipt.files[kind].sha256);
  try { await writeFile(file, bytes, { flag: 'wx' }); }
  catch (error) { if (error.code !== 'EEXIST' || !bytes.equals(await readFile(file))) throw error; }
  files.push({ kind, file, bytes: bytes.length, sha256: sha(bytes) });
}
const after = await json(base);
assert.deepEqual(after, before, 'PDF generation changed science or budget.');
const report = { observedAt: new Date().toISOString(), receipt, files, scientificStateUnchanged: true, totalRequests: after.totalRequests,
  visualInspection: 'not performed by this mechanical renderer; inspect rendered pages separately' };
await writeFile(path.join(target, `operator-render-${Date.now()}.json`), JSON.stringify(report, null, 2) + '\n', { flag: 'wx' });
console.log(JSON.stringify(report, null, 2));
if (receipt.status !== 'succeeded') process.exitCode = 1;
