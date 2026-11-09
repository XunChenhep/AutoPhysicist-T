import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import assert from 'node:assert/strict';

const root = path.resolve(process.argv[2] ?? '');
if (!root.startsWith(path.resolve('output/research-validation') + path.sep)) throw new Error('Expected scoped run directory.');
const { sessionId } = JSON.parse(await readFile(path.join(root, 'session-binding.json'), 'utf8'));
if (!/^v4-[A-Za-z0-9-]+$/.test(sessionId)) throw new Error('Invalid session.');
const base = `http://127.0.0.1:5174/api/v4/sessions/${sessionId}`;
const observations = [];
async function call(suffix, body) {
  const response = await fetch(base + suffix, { method: body ? 'POST' : 'GET', headers: body ? { 'Content-Type': 'application/json' } : {},
    body: body && JSON.stringify(body), signal: AbortSignal.timeout(15000) });
  const data = await response.json();
  observations.push({ at: new Date().toISOString(), suffix, body, status: response.status, revision: data.revision, totalRequests: data.totalRequests });
  assert.equal(response.status, 200);
  return data;
}
const before = await call('');
assert.ok(before.attempts.some(attempt => attempt.id === before.activeAttemptId && attempt.status === 'waiting_manual'));
const packet = await call('/manual-request');
const command = { requestId: `validation:waiting-replay:${before.activeAttemptId}`, action: 'continue' };
const once = await call('/commands', command);
const twice = await call('/commands', command);
const after = await call('');
const packetAfter = await call('/manual-request');
assert.deepEqual(once, before);
assert.deepEqual(twice, before);
assert.deepEqual(after, before);
assert.deepEqual(packetAfter, packet);
const receipt = { schemaVersion: 'operator-waiting-idempotence-v1', applicationRetrieval: false, sessionId, stageId: before.stageId,
  observedAt: new Date().toISOString(), assertions: ['passive refresh unchanged', 'duplicate continue while waiting unchanged', 'request binding and deadlines unchanged', 'no extra author or repair reservation'],
  revision: before.revision, totalRequests: before.totalRequests, observations };
await writeFile(path.join(root, `waiting-idempotence-${Date.now()}.json`), JSON.stringify(receipt, null, 2) + '\n', { flag: 'wx' });
console.log(JSON.stringify(receipt, null, 2));
