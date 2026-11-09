import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, readdir, writeFile, symlink } from 'node:fs/promises';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { SNAPSHOT_MANIFEST, loadFrontendSnapshot, readFrontendSnapshot, writeFrontendSnapshotManifest } from '../frontend-snapshot.mjs';
import { createStableFrontend, runStableFrontend } from '../stable-frontend.mjs';

const contract = letter => ({ schemaVersion: 'autophysicist-release-contract-v1', application: 'autophysicist', packageVersion: '0.1.0',
  fingerprint: letter.repeat(64), sourceFingerprint: letter.repeat(64), workflowFingerprint: 'b'.repeat(64), capacityFingerprint: 'c'.repeat(64), sourceFileCount: 10,
  modelCapacity: { id: 'fixed-test', contextTokens: 1000000, maxOutputTokens: 384000, safetyTokens: 32000, responseBytes: 1600000, httpJsonBytes: 64000000 } });
const html = '<!doctype html><html lang="en"><title>AutoPhysicist</title><body>Research Contract <button>Send</button></body></html>';
async function buildFixture(root, release = contract('a'), label = 'original') {
  await mkdir(path.join(root, 'dist', 'assets'), { recursive: true });
  await writeFile(path.join(root, 'dist', 'index.html'), html);
  await writeFile(path.join(root, 'dist', 'assets', 'main.js'), `export const label = ${JSON.stringify(label)};`);
  await writeFile(path.join(root, 'dist', 'assets', 'main.css'), 'body { color: #fff; }');
  await writeFile(path.join(root, 'dist', 'release-contract.json'), JSON.stringify(release));
  await writeFrontendSnapshotManifest(path.join(root, 'dist'), release);
}
async function fixture() {
  // Test artifacts are intentionally retained in this precisely scoped temp
  // folder: no recursive deletion and no access to production runtime data.
  const root = await mkdtemp(path.join(os.tmpdir(), 'autophysicist-stable-frontend-'));
  await buildFixture(root);
  return root;
}
async function listen(server, t) {
  await new Promise((resolve, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', resolve); });
  t.after(async () => { server.closeAllConnections(); await new Promise(resolve => server.close(resolve)); });
  return server.address().port;
}
async function host(root, backendPort, t) {
  const server = await createStableFrontend({ projectRoot: root, expectedFingerprint: contract('a').fingerprint, backendPort });
  return `http://127.0.0.1:${await listen(server, t)}`;
}
async function rawGet(origin, pathname) {
  return new Promise((resolve, reject) => {
    const request = http.get({ hostname: '127.0.0.1', port: new URL(origin).port, path: pathname }, response => {
      let body = '';
      response.setEncoding('utf8');
      response.on('data', chunk => { body += chunk; });
      response.on('end', () => resolve({ status: response.statusCode, body }));
    });
    request.on('error', reject);
  });
}

test('snapshot manifest verifies exact complete static inventory and release identity', async () => {
  const root = await fixture();
  const snapshot = await readFrontendSnapshot(path.join(root, 'dist'), contract('a').fingerprint);
  assert.equal(snapshot.assets.get('index.html').toString(), html);
  assert.equal(snapshot.manifest.files.length, 4);
  assert.ok(snapshot.manifest.files.every(file => file.bytes > 0 && /^[a-f0-9]{64}$/.test(file.sha256)));
  await assert.rejects(readFrontendSnapshot(path.join(root, 'dist'), contract('d').fingerprint), /does not match/);
});

test('running stable identity, HTML and assets stay pinned after source edits and dist replacement', async t => {
  const root = await fixture();
  const origin = await host(root, 1, t);
  const before = await (await fetch(`${origin}/__autophysicist`)).json();
  assert.equal(before.runtimeMode, 'stable');
  await mkdir(path.join(root, 'src'));
  await writeFile(path.join(root, 'src', 'App.tsx'), '// unrelated work in progress');
  await buildFixture(root, contract('d'), 'new source build');
  assert.deepEqual(await (await fetch(`${origin}/__autophysicist`)).json(), before);
  assert.equal(await (await fetch(`${origin}/?session=read-only-test`)).text(), html);
  assert.match(await (await fetch(`${origin}/assets/main.js`)).text(), /original/);
  assert.equal((await (await fetch(`${origin}/release-contract.json`)).json()).fingerprint, contract('a').fingerprint);
  assert.equal((await fetch(`${origin}/`)).headers.get('cache-control'), 'no-store');
});

test('matching cached snapshot recovers missing frontend after a different dist was built', async () => {
  const root = await fixture();
  await loadFrontendSnapshot(root, contract('a').fingerprint);
  await buildFixture(root, contract('d'), 'new source build');
  const recovered = await loadFrontendSnapshot(root, contract('a').fingerprint);
  assert.match(recovered.assets.get('assets/main.js').toString(), /original/);
  const current = await readFrontendSnapshot(path.join(root, 'dist'), contract('d').fingerprint);
  assert.match(current.assets.get('assets/main.js').toString(), /new source build/);
});

test('availability check is read-only and unavailable old release fails instead of rebuilding', async () => {
  const root = await fixture();
  await runStableFrontend(['--check', '--root', root, '--expected-release', contract('a').fingerprint]);
  assert.deepEqual(await readdir(root), ['dist']);
  await buildFixture(root, contract('d'));
  await assert.rejects(loadFrontendSnapshot(root, contract('a').fingerprint, { checkOnly: true }), /does not match/);
  assert.deepEqual(await readdir(root), ['dist']);
});

test('tampered or missing built assets are rejected before any service starts', async () => {
  const root = await fixture();
  await writeFile(path.join(root, 'dist', 'assets', 'main.js'), 'modified');
  await assert.rejects(loadFrontendSnapshot(root, contract('a').fingerprint), /failed verification/);
  assert.deepEqual(await readdir(root), ['dist']);
  const missing = await mkdtemp(path.join(os.tmpdir(), 'autophysicist-no-build-'));
  await assert.rejects(loadFrontendSnapshot(missing, contract('a').fingerprint), /ENOENT/);
});

test('cached release corruption cannot silently fall back to a different bundle', async () => {
  const root = await fixture();
  await loadFrontendSnapshot(root, contract('a').fingerprint);
  await writeFile(path.join(root, '.runtime', 'frontend-snapshots', contract('a').fingerprint, 'index.html'), 'corrupted cache');
  await assert.rejects(loadFrontendSnapshot(root, contract('a').fingerprint), /failed verification/);
});

test('unsafe paths, duplicated entries and unlisted files cannot enter a snapshot', async () => {
  for (const mutate of [
    value => { value.files[0].path = '../outside.txt'; },
    value => { value.files.push(value.files[0]); },
    value => { value.files[0].bytes = -1; },
    value => { value.files[0].sha256 = 'invalid'; },
    value => { value.releaseContract.modelCapacity.contextTokens = 1; },
  ]) {
    const root = await fixture();
    const manifestPath = path.join(root, 'dist', SNAPSHOT_MANIFEST);
    const value = JSON.parse(await readFile(manifestPath, 'utf8'));
    mutate(value);
    await writeFile(manifestPath, JSON.stringify(value));
    await assert.rejects(readFrontendSnapshot(path.join(root, 'dist'), contract('a').fingerprint));
  }
  const root = await fixture();
  await writeFile(path.join(root, 'dist', 'unlisted.txt'), 'not built');
  await assert.rejects(readFrontendSnapshot(path.join(root, 'dist'), contract('a').fingerprint), /inventory/);
});

test('symlinked snapshot directories are rejected, including Windows junctions', async () => {
  const root = await fixture();
  const linked = path.join(root, 'linked');
  await symlink(path.join(root, 'dist'), linked, process.platform === 'win32' ? 'junction' : 'dir');
  await assert.rejects(readFrontendSnapshot(linked, contract('a').fingerprint), /not links/);
  const cacheTarget = await mkdtemp(path.join(os.tmpdir(), 'autophysicist-cache-junction-'));
  await symlink(cacheTarget, path.join(root, '.runtime'), process.platform === 'win32' ? 'junction' : 'dir');
  await assert.rejects(loadFrontendSnapshot(root, contract('a').fingerprint), /symbolic links/);
});

test('proxy preserves actual browser release header and backend rejection; never stamps a bypass', async t => {
  const root = await fixture();
  const received = [];
  const backend = http.createServer((request, response) => {
    let body = '';
    request.setEncoding('utf8');
    request.on('data', chunk => { body += chunk; });
    request.on('end', () => {
      received.push({ method: request.method, url: request.url, body, release: request.headers['x-autophysicist-release'] });
      const accepted = request.headers['x-autophysicist-release'] === contract('a').fingerprint;
      response.writeHead(accepted ? 200 : 409, { 'Content-Type': 'application/json' });
      response.end(JSON.stringify({ accepted }));
    });
  });
  const origin = await host(root, await listen(backend, t), t);
  for (const fingerprint of [contract('a').fingerprint, contract('d').fingerprint, undefined]) {
    const response = await fetch(`${origin}/api/workspace/action?mode=test`, { method: 'POST',
      headers: { 'Content-Type': 'application/json', ...(fingerprint ? { 'X-AutoPhysicist-Release': fingerprint } : {}) },
      body: '{"message":"Exact original text 中文"}' });
    assert.equal(response.status, fingerprint === contract('a').fingerprint ? 200 : 409);
    await response.text();
  }
  assert.deepEqual(received.map(item => item.release), [contract('a').fingerprint, contract('d').fingerprint, undefined]);
  assert.ok(received.every(item => item.method === 'POST' && item.url === '/api/workspace/action?mode=test' && item.body === '{"message":"Exact original text 中文"}'));
});

test('proxy streams SSE and downloaded bytes without interpreting scientific content', async t => {
  const root = await fixture();
  const backend = http.createServer((request, response) => {
    if (request.url === '/api/events') {
      response.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache' });
      response.write('data: {"status":"paused"}\n\n');
      setTimeout(() => response.end('data: {"end":true}\n\n'), 5);
    } else { response.writeHead(200, { 'Content-Type': 'application/pdf' }); response.end(Buffer.from([0, 1, 2, 255])); }
  });
  const origin = await host(root, await listen(backend, t), t);
  const events = await fetch(`${origin}/api/events`);
  assert.equal(events.headers.get('content-type'), 'text/event-stream');
  assert.equal(await events.text(), 'data: {"status":"paused"}\n\ndata: {"end":true}\n\n');
  assert.deepEqual(Buffer.from(await (await fetch(`${origin}/api/report.pdf`)).arrayBuffer()), Buffer.from([0, 1, 2, 255]));
});

test('static server refuses path traversal and non-API writes and supports HEAD', async t => {
  const root = await fixture();
  const origin = await host(root, 1, t);
  for (const pathname of ['/../package.json', '/%2e%2e/package.json', '/assets%5cmain.js', '/%00', '/%zz']) {
    assert.equal((await rawGet(origin, pathname)).status, 400);
  }
  assert.equal((await fetch(`${origin}/src/App.tsx`)).status, 404);
  assert.equal((await fetch(`${origin}/`, { method: 'POST', body: '{}' })).status, 405);
  const head = await fetch(`${origin}/`, { method: 'HEAD' });
  assert.equal(head.status, 200);
  assert.equal(await head.text(), '');
  assert.equal(Number(head.headers.get('content-length')), Buffer.byteLength(html));
});

test('API outage is a real proxy error without making the pinned frontend unreadable', async t => {
  const root = await fixture();
  const backend = http.createServer();
  await new Promise(resolve => backend.listen(0, '127.0.0.1', resolve));
  const backendPort = backend.address().port;
  await new Promise(resolve => backend.close(resolve));
  const origin = await host(root, backendPort, t);
  const response = await fetch(`${origin}/api/health`);
  assert.equal(response.status, 502);
  assert.match((await response.json()).error, /backend is unavailable/);
  assert.equal((await fetch(`${origin}/`)).status, 200);
  assert.equal((await fetch(`${origin}/__autophysicist`)).status, 200);
});

test('CLI requires exact local configuration and rejects arbitrary proxy targets', async () => {
  await assert.rejects(runStableFrontend(['--root', '/tmp', '--backend-url', 'https://example.invalid']), /Unknown/);
  await assert.rejects(runStableFrontend(['--root', '/tmp']), /expected backend release/);
  await assert.rejects(runStableFrontend(['--root', '/tmp', '--expected-release', contract('a').fingerprint, '--port', '42', '--backend-port', '42']), /distinct/);
});
