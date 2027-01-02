// Check the public files against the checkout before exercising the real site.
// GitHub Pages can take time to refresh its CDN after the deployment completes.
import { readFile, readdir } from 'node:fs/promises';
import { setTimeout as delay } from 'node:timers/promises';

process.env.GALLERY_URL ||= 'https://colorlibhq.github.io/email-templates/';
const base = new URL(process.env.GALLERY_URL);
const root = new URL('../', import.meta.url);
const pending = new Map([['index.html', new URL('./', base)]]);
for (const dir of ['gallery', 'gallery/packs', 'screenshots']) {
  for (const file of await readdir(new URL(dir + '/', root), { withFileTypes: true })) {
    if (!file.isFile() || !/\.(js|css|svg|jpg)$/.test(file.name)) continue;
    const path = dir + '/' + file.name;
    pending.set(path, new URL(path, base));
  }
}

async function compare(path, url) {
  const local = await readFile(new URL(path, root));
  try {
    const response = await fetch(url, { redirect: 'error', signal: AbortSignal.timeout(15000) });
    if (!response.ok) return 'HTTP ' + response.status;
    if (!local.equals(Buffer.from(await response.arrayBuffer()))) return 'content differs';
    pending.delete(path);
  } catch (error) {
    return error.cause?.message || error.message;
  }
}

const total = pending.size;
const deadline = Date.now() + 180000;
while (pending.size) {
  const files = [...pending];
  const differences = [];
  for (let i = 0; i < files.length; i += 6) {
    await Promise.all(files.slice(i, i + 6).map(async ([path, url]) => {
      const problem = await compare(path, url);
      if (problem) differences.push(`${path} (${problem})`);
    }));
  }
  if (!differences.length) break;
  console.warn('Waiting for Pages to match the checkout', differences.slice(0, 8));
  if (Date.now() >= deadline) throw new Error(`${pending.size} Pages files still differ at ${base}`);
  await delay(10000);
}
console.log(`All ${total} published files match the checkout at ${base}`);
await import('./browser.mjs');
await import('./builder.browser.mjs');
await import('./home.browser.mjs');
await import('./composer.browser.mjs');
await import('./layouts.browser.mjs');
await import('./checks.browser.mjs');
await import('./inline.browser.mjs');
await import('./links.browser.mjs');
await import('./previews.browser.mjs');
await import('./design-contrast.browser.mjs');
