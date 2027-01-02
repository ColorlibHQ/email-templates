// Optional loopback-only Workbench companion. Static Pages and the dev server never run it.
import { randomBytes } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { pathToFileURL } from 'node:url';
import { createTransports } from './transports.mjs';
import { createProviders } from './providers.mjs';
import { ProviderError } from './provider-http.mjs';
import '../gallery/catalog.js';
import '../gallery/core.js';
import '../gallery/format.js';
import '../gallery/kit.js';
import '../gallery/delivery.js';

const root = new URL('../', import.meta.url);
const ids = new Set(['account', 'blank', ...EmailCatalog.map(t => String(t.id))]);
const mime = { html: 'text/html', js: 'text/javascript', css: 'text/css', svg: 'image/svg+xml', jpg: 'image/jpeg' };
const assets = /^\/(index\.html|LICENSE-MIT|gallery\/[\w-]+\.(js|css|svg)|gallery\/packs\/\w+\.js|screenshots\/\d+\.jpg)$/;

async function restore(draft) {
  if (!ids.has(draft?.id)) throw new Error('Unknown template');
  await import('../gallery/packs/' + draft.id + '.js');
  const pack = EmailPacks[draft.id];
  const { state, message } = EmailDelivery.restore(pack, draft);
  return { pack, state, message };
}

async function messageFor(draft) {
  const { pack, state, message } = await restore(draft);
  const email = EmailDelivery.prepare(pack, state, message);
  email.subject = '[Test] ' + email.subject;
  return email;
}

export function workbenchServer(transports = createTransports(), platforms = createProviders()) {
  const token = randomBytes(32).toString('hex');
  const options = Object.fromEntries(Object.entries(transports).map(([id, { from, to, ready, hint }]) =>
    [id, { from, to, ready, hint }]));
  const providers = Object.fromEntries(Object.entries(platforms).map(([id, api]) => [id, api.config]));
  const settings = Buffer.from(JSON.stringify({ token, options, providers })).toString('base64');
  let busy = false, lastSend = 0;

  async function saveToProvider(res, data) {
    const { provider, operation, project, name, audience } = data;
    if (typeof provider !== 'string' || !Object.hasOwn(platforms, provider) || !platforms[provider].config.ready) {
      return res.writeHead(400).end(JSON.stringify({ message: 'Configure the provider and restart Workbench.' }));
    }
    const api = platforms[provider];
    try {
      if (operation === 'audiences') {
        if (!api.audiences) return res.writeHead(400).end(JSON.stringify({ message: 'This provider has no audience selector.' }));
        return res.end(JSON.stringify({ audiences: await api.audiences() }));
      }
      const { pack, state, message } = await restore(project);
      const result = await api.save({ operation, name, audience }, pack, state, message);
      res.end(JSON.stringify(result));
    } catch (error) {
      const known = error instanceof ProviderError;
      res.writeHead(known ? 502 : 400).end(JSON.stringify({
        message: known ? error.message : 'Check the draft, subject and images before saving.',
      }));
    }
  }

  async function handle(req, res) {
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Content-Security-Policy', "frame-ancestors 'none'; base-uri 'none'; object-src 'none'; form-action 'none'");
    res.setHeader('Cross-Origin-Resource-Policy', 'same-origin');
    res.setHeader('Referrer-Policy', 'no-referrer');
    const reply = (code, message) => res.writeHead(code, { 'Content-Type': 'application/json' }).end(JSON.stringify({ message }));
    const host = '127.0.0.1:' + req.socket.localPort;
    if (req.headers.host !== host) return reply(403, 'Use the local Workbench address.');
    const path = req.url === '/' ? '/index.html' : req.url;
    if (req.method === 'GET' && assets.test(path)) {
      let content = await readFile(new URL(path.slice(1), root));
      if (path === '/index.html') {
        content = content.toString('utf8').replace('</head>', '<meta name="local-workbench" content="' + settings + '"></head>');
      }
      return res.writeHead(200, { 'Content-Type': mime[path.split('.').pop()] || 'text/plain' }).end(content);
    }
    if (req.method !== 'POST' || !['/api/test', '/api/provider'].includes(path)) return reply(404, 'Not found.');
    if (req.headers.origin !== 'http://' + host || req.headers['x-workbench-token'] !== token) {
      return reply(403, 'Refresh the local Workbench and try again.');
    }
    if (req.headers['content-type'] !== 'application/json') return reply(415, 'Expected a JSON draft.');
    if (busy) return reply(429, 'Wait for the current request to finish.');
    if (path === '/api/test' && Date.now() - lastSend < 2000) return reply(429, 'Wait a moment before testing again.');
    busy = true;
    try {
      const chunks = [];
      let size = 0;
      for await (const chunk of req) {
        size += chunk.length;
        if (size > EmailDelivery.maxBytes) return reply(413, 'Draft exceeds 16 MiB. Use smaller images.');
        chunks.push(chunk);
      }
      let email, transport;
      try {
        const data = JSON.parse(Buffer.concat(chunks).toString());
        if (path === '/api/provider') {
          res.setHeader('Content-Type', 'application/json');
          return await saveToProvider(res, data);
        }
        const { provider, project } = data;
        if (typeof provider !== 'string' || !Object.hasOwn(transports, provider)) return reply(400, 'Unknown transport.');
        if (provider === 'cloudflare' && !EmailDelivery.transactional(project?.id)) {
          return reply(400, 'Cloudflare accepts transactional emails only.');
        }
        transport = transports[provider];
        if (!transport.ready) return reply(400, transport.hint);
        email = await messageFor(project);
      } catch {
        return reply(400, 'Check the draft, subject and images before sending.');
      }
      lastSend = Date.now();
      try {
        return reply(200, await transport.send(email));
      } catch (error) {
        // Only sanitized errors from our closed set of transport adapters.
        return reply(502, error.message);
      }
    } finally {
      busy = false;
    }
  }

  return createServer((req, res) => {
    handle(req, res).catch(() => res.writeHead(404).end('Unavailable'));
  });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  if (process.argv[2]) process.loadEnvFile(process.argv[2]);
  const server = workbenchServer();
  server.on('error', () => {
    console.error('Cannot start the local Workbench. Try another PORT.');
    process.exitCode = 1;
  });
  server.listen(Number(process.env.PORT || 4179), '127.0.0.1', () => {
    console.log('Email Workbench  http://127.0.0.1:' + server.address().port + '/#studio');
    console.log('Use Send & export for test messages and provider drafts. Press Ctrl+C to stop.');
  });
}
