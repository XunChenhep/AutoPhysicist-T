import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { createHash } from 'node:crypto';
import assert from 'node:assert/strict';

// Admission of a predeclared evidence selection. No synthesis, truncation, search, or author calls.
const root = path.resolve(process.argv[2] ?? '');
if (!root.startsWith(path.resolve('output/research-validation') + path.sep)) throw new Error('Expected scoped validation run.');
const { sessionId } = JSON.parse(await readFile(path.join(root, 'session-binding.json'), 'utf8'));
if (!/^v4-[A-Za-z0-9-]+$/.test(sessionId)) throw new Error('Invalid session.');
const base = `http://127.0.0.1:5174/api/v4/sessions/${sessionId}`;
const selection = JSON.parse(await readFile(path.join(root, 'literature/upload-selection.json'), 'utf8'));
const sha = value => createHash('sha256').update(value).digest('hex');
const observations = [];
for (const item of selection.files) {
  if (!/^[A-Za-z0-9.-]+\.evidence\.json$/.test(item.fileName)) throw new Error('Unsafe selected evidence name.');
  const evidence = JSON.parse(await readFile(path.join(root, 'literature', item.fileName), 'utf8'));
  assert.equal(evidence.accessLevel, item.accessLevel);
  const bytes = Buffer.from(evidence.contentBase64, 'base64');
  assert.equal(sha(bytes), item.payloadSha256);
  assert.equal(bytes.length, item.payloadBytes);
  const contextResponse = await fetch(base + '/context', { signal: AbortSignal.timeout(15000) });
  assert.equal(contextResponse.status, 200);
  const context = await contextResponse.json();
  if (context.activeAttemptId || context.terminal || context.stageId !== 'literature_survey') throw new Error('Evidence admission requires the accepted Source checkpoint before any literature request.');
  const body = { requestId: `validation:evidence:${item.payloadSha256}`, inputFingerprint: context.inputFingerprint, evidence };
  const response = await fetch(base + '/evidence', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), signal: AbortSignal.timeout(30000) });
  const result = await response.json();
  const receipt = { observedAt: new Date().toISOString(), route: '/evidence', status: response.status, input: body, result };
  await writeFile(path.join(root, `${Date.now()}-${item.fileName}.admission.json`), JSON.stringify(receipt, null, 2) + '\n', { flag: 'wx' });
  assert.equal(response.status, 200, JSON.stringify(result).slice(0, 500));
  observations.push({ fileName: item.fileName, artifactId: result.artifacts?.at(-1)?.id, revision: result.revision, totalRequests: result.totalRequests });
}
console.log(JSON.stringify(observations, null, 2));
