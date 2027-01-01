// Workbench home uses the browser's own storage, even on a static deployment.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { chromium } from 'playwright-core';

const url = new URL(process.env.GALLERY_URL || new URL('../index.html', import.meta.url));
const browser = await chromium.launch({ channel: 'chrome' });
try {
  const page = await browser.newPage({ viewport: { width: 1366, height: 900 }, serviceWorkers: 'block' });
  page.setDefaultTimeout(15000);
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  await page.context().route(/^https?:/, route => {
    const req = route.request();
    if (req.method() === 'GET' && req.url().startsWith(new URL('./', url).href)) return route.continue();
    errors.push('Unexpected request to ' + req.url());
    return route.abort();
  });
  const click = selector => page.locator(selector).click();
  const ready = () => page.locator('#home-recent[aria-busy=false]').waitFor();
  async function home() {
    const link = await page.locator('#bench-link').boundingBox();
    assert.ok(link && link.x >= 0 && link.x + link.width <= page.viewportSize().width, 'Home link fits in the header');
    await click('#bench-link');
    await page.waitForURL(/#studio$/);
    await ready();
    await page.locator('#home-projects[aria-busy=false]').waitFor();
  }
  async function upload(buffer) {
    const choosing = page.waitForEvent('filechooser');
    await click('#home-upload');
    await (await choosing).setFiles({ name: 'local.workbench.json', mimeType: 'application/json', buffer });
  }
  async function fits() {
    for (const width of [320, 390, 768, 1366]) {
      await page.setViewportSize({ width, height: 800 });
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'Home overflow at ' + width);
      assert.ok(await page.isVisible('#bench-link'));
    }
  }

  await page.goto(url.href + '#studio');
  await page.locator('#home-recent .home-empty').waitFor();
  await page.locator('#home-projects .home-empty').waitFor();
  assert.ok(await page.isHidden('#library') && await page.isHidden('#bench'));
  await fits();
  await page.setViewportSize({ width: 320, height: 740 });
  await click('#home-blank');
  await page.waitForURL(/#edit\/blank$/);
  await page.locator('#bench .editor').waitFor();
  await home();
  await click('#home-kit');
  await page.waitForURL(/#workbench$/);
  await page.locator('#destination').waitFor();
  await home();
  await click('#home-gallery');
  await page.fill('#search', 'Cedar Court');
  await home();
  await click('#home-gallery');
  assert.equal(await page.inputValue('#search'), 'Cedar Court');
  await click('.custom[href="#edit/46"]');
  await page.setViewportSize({ width: 1366, height: 900 });

  // Named copies and autosaves have independent contents and lifetimes.
  const title = 'Neighborhood <b>news</b>';
  await page.fill('#field-0', title);
  await click('#projects');
  await page.fill('#library-name', 'Approved copy');
  await click('#library-save');
  await page.locator('#library-list').filter({ hasText: 'Approved copy' }).waitFor();
  await click('#library-close');
  await page.fill('#field-0', 'In progress');
  await home(); // No delay to wait for the debounced autosave.
  const recent = page.locator('#home-recent [data-home-open]');
  const project = page.locator('#home-projects [data-home-open]');
  assert.match(await recent.textContent(), /In progress/);
  assert.match(await project.textContent(), /Approved copy/);
  await page.reload();
  await ready();
  await recent.click();
  assert.equal(await page.inputValue('#field-0'), 'In progress');
  await page.fill('#field-0', title + ' revision');
  await home();
  assert.equal(await recent.count(), 1);
  assert.ok((await recent.textContent()).includes(title + ' revision'));
  assert.equal(await recent.locator('b').count(), 0);
  await fits();
  page.once('dialog', d => d.dismiss());
  await click('[data-home-delete]');
  assert.equal(await recent.count(), 1);
  page.once('dialog', d => d.accept());
  await click('[data-home-delete]');
  await page.locator('#home-recent .home-empty').waitFor();
  await project.click();
  assert.equal(await page.inputValue('#field-0'), title);

  await click('#delivery-open');
  const downloading = page.waitForEvent('download');
  await click('#save-draft');
  const file = await downloading;
  const bytes = await readFile(await file.path());
  await file.delete();
  await click('#dismiss');
  await page.fill('#field-0', 'Later edits');
  await home();
  await upload(Buffer.from('{"id":"../invalid"}'));
  await page.locator('#home-error').filter({ hasText: '.workbench.json' }).waitFor();
  await upload(bytes);
  assert.equal(await page.inputValue('#field-0'), title);
  await home();
  assert.equal(await recent.count(), 2);
  assert.match(await recent.first().getAttribute('aria-label'), /Cedar Court/);
  for (let i = 0; i < 3; i++) {
    await upload(bytes);
    await page.locator('#field-0').waitFor();
    await home();
  }
  assert.equal(await recent.count(), 4);
  await click('#home-recent .home-more');
  assert.equal(await recent.count(), 5);
  await click('#home-recent .home-more');
  assert.equal(await recent.count(), 4);
  await click('#home-gallery');
  await page.evaluate(() => {
    Object.defineProperty(window, 'indexedDB', { get() { throw new DOMException('Denied', 'SecurityError'); } });
  });
  await home();
  assert.match(await page.textContent('#home-recent'), /unavailable/);
  assert.match(await page.textContent('#home-projects'), /unavailable/);
  assert.ok(await page.isEnabled('#home-upload'));
  assert.deepEqual(errors, []);
  console.log('Workbench home, drafts, autosaves, project snapshots and mobile layouts passed.');
} finally {
  await browser.close();
}
