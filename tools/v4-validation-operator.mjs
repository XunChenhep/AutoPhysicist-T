import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { createHash, randomUUID } from 'node:crypto';

// Operator transport only: never authors science, edits app-data, or invokes execution.
const [directory, action, argument] = process.argv.slice(2);
const root = path.resolve(directory ?? '');
if (!root.startsWith(path.resolve('output/research-validation') + path.sep)) throw new Error('Expected an existing research-validation directory.');
const origin = 'http://127.0.0.1:5174';
const stamp = new Date().toISOString().replace(/[:.]/g, '-');
const json = async file => JSON.parse(await readFile(path.join(root, file), 'utf8'));
const save = async (file, data) => writeFile(path.join(root, file), JSON.stringify(data, null, 2) + '\n', { flag: 'wx' });
const sha = data => createHash('sha256').update(data).digest('hex');
async function request(route, body) {
  const method = body === undefined ? 'GET' : 'POST';
  const startedAt = new Date().toISOString();
  const response = await fetch(origin + route, { method, headers: body === undefined ? {} : { 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body), signal: AbortSignal.timeout(180000) });
  const raw = await response.text();
  let result; try { result = JSON.parse(raw); } catch { result = { text: raw }; }
  await save(`${stamp}-${action}-${randomUUID().slice(0, 8)}.receipt.json`, { startedAt, finishedAt: new Date().toISOString(), method, route, status: response.status,
    input: body, response: result, rawResponseSha256: sha(raw) });
  if (!response.ok) throw new Error(`HTTP ${response.status}: ${raw.slice(0, 1200)}`);
  return result;
}
function summary(session) {
  return { id: session.id, revision: session.revision, status: session.status, stageId: session.stageId, totalRequests: session.totalRequests, repairIssues: session.repairIssues,
    activeAttemptId: session.activeAttemptId, terminal: session.terminal, budget: session.budget,
    stages: session.stages && Object.fromEntries(Object.entries(session.stages).filter(([id, value]) => id === session.stageId || value.status !== 'not_started')),
    attempts: session.attempts?.map(({ id, stageId, status, error, issues, disposition }) => ({ id, stageId, status, error, issues, disposition })) };
}
let result;
if (action === 'create') {
  try { await readFile(path.join(root, 'session-binding.json')); throw new Error('Run already has a session binding.'); }
  catch (error) { if (error.code !== 'ENOENT') throw error; }
  result = await request('/api/v4/manual-research/sessions', await json('create-session.input.json'));
  await save('session-binding.json', { sessionId: result.id, createdAt: new Date().toISOString(), sourceVersion: 'arXiv:2512.01836v1', operator: 'assistant-manual-validation' });
} else {
  const binding = await json('session-binding.json');
  if (!/^v4-[A-Za-z0-9-]+$/.test(binding.sessionId)) throw new Error('Invalid bound session.');
  const base = `/api/v4/sessions/${binding.sessionId}`;
  if (action === 'read') result = await request(base);
  else if (action === 'command') {
    if (!['continue', 'pause', 'recover', 'stop'].includes(argument)) throw new Error('Unsupported explicit operator command.');
    result = await request(base + '/commands', { requestId: `validation:${argument}:${randomUUID()}`, action: argument });
  } else if (action === 'request') {
    result = await request(base + '/manual-request');
    const prefix = `${result.stageId}-${result.attemptId}`;
    await save(`${prefix}.request.json`, result);
    await writeFile(path.join(root, `${prefix}.prompt.txt`), result.preparedInput.prompt, { flag: 'wx' });
    console.log(JSON.stringify({ stageId: result.stageId, attemptId: result.attemptId, inputBytes: result.preparedInput.inputBytes,
      requestFile: path.join(root, `${prefix}.request.json`), promptFile: path.join(root, `${prefix}.prompt.txt`) }, null, 2));
    process.exit(0);
  } else if (action === 'submit') {
    const file = path.resolve(root, argument ?? '');
    if (!file.startsWith(root + path.sep) || !file.endsWith('.submission.json')) throw new Error('Expected an explicit bound submission JSON inside this run.');
    result = await request(base + '/manual-response', JSON.parse(await readFile(file, 'utf8')));
  } else if (action === 'delivery') result = await request(base + '/final-delivery');
  else throw new Error('Unknown action.');
}
console.log(JSON.stringify(action === 'delivery' ? result : summary(result), null, 2));
