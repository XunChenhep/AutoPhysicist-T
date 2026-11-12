import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadFrontendSnapshot } from './frontend-snapshot.mjs';

const contentTypes = Object.freeze({ '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg',
  '.webp': 'image/webp', '.woff': 'font/woff', '.woff2': 'font/woff2', '.ttf': 'font/ttf', '.wasm': 'application/wasm',
  '.txt': 'text/plain; charset=utf-8', '.pdf': 'application/pdf', '.map': 'application/json' });
const hopHeaders = new Set(['connection', 'keep-alive', 'proxy-authenticate', 'proxy-authorization', 'te', 'trailer', 'transfer-encoding', 'upgrade']);
const hasControl = value => [...value].some(character => character.charCodeAt(0) < 32 || character.charCodeAt(0) === 127);
function forwardedHeaders(headers) {
  const named = new Set((headers.connection ?? '').split(',').map(name => name.trim().toLowerCase()));
  return Object.fromEntries(Object.entries(headers).filter(([name]) => !hopHeaders.has(name) && !named.has(name)));
}
function json(response, status, body) {
  response.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  response.end(JSON.stringify(body));
}
function port(value, allowZero = false) {
  const result = Number(value);
  if (!Number.isInteger(result) || result < (allowZero ? 0 : 1) || result > 65535) throw new Error('Invalid local service port.');
  return result;
}

/** An immutable in-memory bundle, not a view of the mutable dist directory.
 * The proxy never manufactures release headers: backend write guards retain
 * the browser's actual identity, including missing or incompatible identities.
 */
export async function createStableFrontend({ projectRoot, expectedFingerprint, backendPort }) {
  const root = path.resolve(projectRoot);
  const targetPort = port(backendPort);
  const snapshot = await loadFrontendSnapshot(root, expectedFingerprint);
  const identity = JSON.stringify({ ok: true, service: 'autophysicist', role: 'frontend', status: 'ready',
    runtimeMode: 'stable', projectRoot: root, releaseContract: snapshot.manifest.releaseContract });
  const server = http.createServer((request, response) => {
    const rawPath = (request.url ?? '').split('?')[0];
    if (rawPath === '/__autophysicist' && ['GET', 'HEAD'].includes(request.method)) {
      response.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
      response.end(request.method === 'HEAD' ? undefined : identity);
      return;
    }
    if (rawPath === '/api' || rawPath.startsWith('/api/')) {
      const upstream = http.request({ hostname: '127.0.0.1', port: targetPort, path: request.url,
        method: request.method, headers: { ...forwardedHeaders(request.headers), host: `127.0.0.1:${targetPort}` } }, result => {
        response.writeHead(result.statusCode ?? 502, forwardedHeaders(result.headers));
        result.on('error', () => response.destroy());
        result.pipe(response);
      });
      // Long scientific requests and SSE streams use their existing controller
      // deadlines. This transport must not introduce an arbitrary short timeout.
      upstream.on('error', () => {
        if (!response.headersSent) json(response, 502, { ok: false, error: 'The local backend is unavailable. Existing research records were not changed by the frontend.' });
        else response.destroy();
      });
      request.on('aborted', () => upstream.destroy());
      response.on('close', () => { if (!response.writableFinished) upstream.destroy(); });
      request.pipe(upstream);
      return;
    }
    if (!['GET', 'HEAD'].includes(request.method)) { json(response, 405, { error: 'Only local API routes accept writes.' }); return; }
    let pathname;
    try { pathname = decodeURIComponent(rawPath); } catch { json(response, 400, { error: 'Invalid local asset path.' }); return; }
    if (!pathname.startsWith('/') || /[\\:]/.test(pathname) || hasControl(pathname) || pathname.split('/').some(part => part === '.' || part === '..')) {
      json(response, 400, { error: 'Invalid local asset path.' }); return;
    }
    const name = pathname === '/' ? 'index.html' : pathname.slice(1);
    const bytes = snapshot.assets.get(name);
    if (!bytes) { json(response, 404, { error: 'This asset is not part of the running frontend snapshot.' }); return; }
    response.writeHead(200, { 'Content-Type': contentTypes[path.extname(name).toLowerCase()] ?? 'application/octet-stream',
      'Content-Length': bytes.length, 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' });
    response.end(request.method === 'HEAD' ? undefined : bytes);
  });
  server.requestTimeout = 0;
  return server;
}

export async function runStableFrontend(args) {
  const options = {};
  for (let index = 0; index < args.length; index += 1) {
    const key = args[index];
    if (key === '--check') options.check = true;
    else if (['--root', '--port', '--backend-port', '--expected-release'].includes(key) && args[index + 1]) {
      if (Object.hasOwn(options, key)) throw new Error(`Duplicate option: ${key}`);
      options[key] = args[++index];
    } else throw new Error(`Unknown or incomplete option: ${key}`);
  }
  if (!options['--root'] || !options['--expected-release']) throw new Error('The project root and expected backend release are required.');
  if (options.check) {
    await loadFrontendSnapshot(path.resolve(options['--root']), options['--expected-release'], { checkOnly: true });
    process.stdout.write('A verified matching frontend snapshot is available.\n');
    return;
  }
  const frontendPort = port(options['--port']);
  const backendPort = port(options['--backend-port']);
  if (frontendPort === backendPort) throw new Error('Frontend and backend ports must be distinct.');
  const server = await createStableFrontend({ projectRoot: options['--root'], expectedFingerprint: options['--expected-release'], backendPort });
  await new Promise((resolve, reject) => { server.once('error', reject); server.listen(frontendPort, '127.0.0.1', resolve); });
  process.stdout.write(`AutoPhysicist stable frontend: http://127.0.0.1:${frontendPort} (release ${options['--expected-release']})\n`);
  return server;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  runStableFrontend(process.argv.slice(2)).catch(error => {
    process.stderr.write(`Stable frontend startup refused: ${error.message}\nAt a safe checkpoint, build and restart the matching backend and frontend with start_autophysicist. No research record was changed.\n`);
    process.exitCode = 1;
  });
}
