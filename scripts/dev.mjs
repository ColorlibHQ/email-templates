/**
 * Dev server for the template gallery.
 *
 *   npm run dev
 *
 * Serves the repo over HTTP, rebuilds a template when its source changes, and
 * reloads the browser over Server-Sent Events. No dependencies beyond chokidar
 * (already needed for the watcher) — a static file server and an SSE stream are
 * about ninety lines, which is a better trade than the ~120 transitive packages
 * a general-purpose dev server brings with it.
 *
 * Files are served byte-for-byte as they sit on disk. The single exception is a
 * clearly-marked reload snippet appended to HTML responses, which never touches
 * the file itself. That fidelity is the point: a bundler-style dev server
 * rewrites relative asset URLs (Vite turns url('images/x.jpg') into
 * url('/1/images/x.jpg')), which makes the preview disagree with the file you
 * actually send and hides broken paths.
 */
import { createServer } from 'node:http';
import { readFile, stat } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { dirname, join, extname, relative, resolve, sep } from 'node:path';
import { spawn } from 'node:child_process';
import chokidar from 'chokidar';

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), '..');
const PORT = Number(process.env.PORT) || 3000;
const OPEN = !process.argv.includes('--no-open');
const RELOAD_PATH = '/__dev-reload';

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.zip': 'application/zip',
  '.txt': 'text/plain; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.png': 'image/png',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.avif': 'image/avif',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
};

const RELOAD_SNIPPET = `
<!-- injected by \`npm run dev\` for live reload — not part of the template -->
<script>new EventSource('${RELOAD_PATH}').onmessage = () => location.reload();</script>
`;

const clients = new Set();

function reloadBrowsers() {
  for (const res of clients) res.write('data: reload\n\n');
}

const server = createServer(async (req, res) => {
  const url = new URL(req.url, 'http://localhost');

  if (url.pathname === RELOAD_PATH) {
    res.writeHead(200, {
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-cache',
      Connection: 'keep-alive',
    });
    res.write('retry: 1000\n\n');
    clients.add(res);
    req.on('close', () => clients.delete(res));
    return;
  }

  // The repo ships no favicon; answer the browser's automatic request quietly
  // rather than leaving a 404 in every preview's console.
  if (url.pathname === '/favicon.ico') {
    res.writeHead(204).end();
    return;
  }

  // Resolve inside the repo only — never let a request escape the root.
  let path;
  try { path = decodeURIComponent(url.pathname); }
  catch { res.writeHead(400).end('Invalid path'); return; }
  if (path.split(/[\\/]/).some(part => part.startsWith('.')) || /\.(env|workbench\.json)$/i.test(path)) {
    res.writeHead(404).end('Not found');
    return;
  }
  const requested = resolve(repoRoot, '.' + path);
  if (requested !== repoRoot && !requested.startsWith(repoRoot + sep)) {
    res.writeHead(403).end('Forbidden');
    return;
  }

  let file = requested;
  try {
    if ((await stat(file)).isDirectory()) file = join(file, 'index.html');
  } catch {
    res.writeHead(404, { 'Content-Type': 'text/html; charset=utf-8' })
      .end(`<h1>404</h1><p>${url.pathname}</p><p><a href="/">Back to the gallery</a></p>`);
    return;
  }

  try {
    const ext = extname(file).toLowerCase();
    const body = await readFile(file);
    const headers = {
      'Content-Type': MIME[ext] ?? 'application/octet-stream',
      'Cache-Control': 'no-store',
    };
    if (ext === '.html') {
      const html = body.toString('utf8');
      const withReload = html.includes('</body>')
        ? html.replace('</body>', `${RELOAD_SNIPPET}</body>`)
        : html + RELOAD_SNIPPET;
      res.writeHead(200, headers).end(withReload);
    } else {
      res.writeHead(200, headers).end(body);
    }
  } catch {
    res.writeHead(404).end('Not found');
  }
});

function openBrowser(url) {
  const cmd = process.platform === 'darwin' ? 'open'
    : process.platform === 'win32' ? 'start'
    : 'xdg-open';
  spawn(cmd, [url], { stdio: 'ignore', detached: true, shell: process.platform === 'win32' })
    .on('error', () => {})
    .unref();
}

server.on('error', (err) => {
  if (err.code === 'EADDRINUSE') {
    console.error(`  Port ${PORT} is in use. Try: PORT=3001 npm run dev`);
    process.exit(1);
  }
  throw err;
});

// A fresh process picks up catalog and renderer edits on every build, even
// after a syntax error. A failed build leaves the watcher running for the fix.
function rebuild(files) {
  const child = spawn(process.execPath, [fileURLToPath(import.meta.url), '--build', ...files], {
    stdio: 'inherit',
  });
  return new Promise(resolve => {
    child.on('error', err => console.error(err.message));
    child.on('close', code => {
      if (code !== 0) console.error('  Build failed. Waiting for changes.');
      resolve(code === 0);
    });
  });
}

// Chokidar 5 watches directories, not glob patterns. Include new template
// directories but skip generated HTML and packs so builds cannot trigger loops.
function ignored(path) {
  const [top, child] = relative(repoRoot, path).split(sep);
  if (!top || top === 'index.html' || top === 'src') return false;
  if (top === 'gallery') return child === 'packs';
  return !/^\d+$/.test(top) || Boolean(child && child !== 'images');
}

const pending = new Set();
let timer;
let queue = Promise.resolve();
function changed(event, path) {
  if (event === 'addDir' || event === 'unlinkDir') return;
  const file = relative(repoRoot, path).split(sep).join('/');
  const id = file.match(/^src\/(\d+)\.(?:mjml|presets\.json)$/)?.[1] || file.match(/^(\d+)\/images\//)?.[1];
  if (id) pending.add(id + '.mjml');
  else if (/^src\/(partials|kits)\/.*\.mjml$/.test(file) || /^gallery\/(catalog|core)\.js$/.test(file)) {
    pending.add('*');
  } else if (file !== 'index.html' && !/^gallery\/.*\.(js|css|svg)$/.test(file)) return;

  console.log(`  [${event}] ${file}`);
  clearTimeout(timer);
  timer = setTimeout(() => {
    const files = [...pending];
    pending.clear();
    queue = queue.then(async () => {
      if (!files.length || await rebuild(files)) reloadBrowsers();
    });
  }, 80);
}

if (process.argv[2] === '--build') {
  const { buildAll, buildOne } = await import('./build.mjs');
  const files = process.argv.slice(3);
  if (files.includes('*')) await buildAll();
  else for (const file of files) await buildOne(file);
} else {
  await rebuild(['*']);
  chokidar.watch(repoRoot, { ignoreInitial: true, ignored })
    .on('all', changed)
    .on('error', err => console.error('  Watch error:', err.message));
  server.listen(PORT, 'localhost', () => {
    const url = `http://localhost:${PORT}/`;
    console.log(`\n  Gallery:  ${url}`);
    console.log('  Watching: src, gallery, index.html and template images\n');
    if (OPEN) openBrowser(url);
  });
}

for (const signal of ['SIGINT', 'SIGTERM']) {
  process.on(signal, () => {
    for (const res of clients) res.end();
    server.close(() => process.exit(0));
  });
}
