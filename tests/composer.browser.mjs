// Real browser storage and downloads, safe to run on the public static site.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { chromium } from 'playwright-core';
import '../gallery/core.js';
import '../gallery/styles.js';
import '../gallery/blocks.js';
import '../gallery/delivery.js';
import '../gallery/packs/common.js';
import '../gallery/packs/blank.js';
import '../gallery/zip.js';

const url = new URL(process.env.GALLERY_URL || new URL('../index.html', import.meta.url));
const browser = await chromium.launch({ channel: 'chrome' });
try {
  const page = await browser.newPage({ viewport: { width: 1366, height: 900 }, serviceWorkers: 'block' });
  page.setDefaultTimeout(15000);
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  page.on('console', m => { if (m.type() === 'error') errors.push(m.text().slice(0, 180)); });
  await page.context().route(/^https?:/, route => {
    const req = route.request();
    if (req.method() === 'GET' && req.url().startsWith(new URL('./', url).href)) return route.continue();
    errors.push('Unexpected request to ' + req.url());
    return route.abort();
  });
  const click = selector => page.locator(selector).click();
  const mail = page.frameLocator('#mail');
  const download = async selector => {
    const waiting = page.waitForEvent('download');
    await click(selector);
    const file = await waiting;
    const bytes = await readFile(await file.path());
    await file.delete();
    return bytes;
  };
  async function save(name) {
    await click('[data-action=save-block]');
    await page.fill('#block-name', name);
    await click('#save-block .primary');
    await page.locator('#save-block').waitFor({ state: 'detached' });
  }
  async function library() {
    await click('[data-action=add]');
    await click('[aria-controls=saved-blocks]');
    await page.locator('[data-reuse]').first().waitFor();
  }
  await page.goto(url.href + '#studio');
  await click('#home-blank');
  await page.waitForURL(/#edit\/blank$/);
  await page.locator('#canvas-start').waitFor();
  assert.ok(await page.isDisabled('#zip'));
  assert.ok(await page.isDisabled('[data-section="0"] [data-action=toggle]'));
  assert.equal(await page.inputValue('#field-0'), '');
  await page.fill('#field-0', 'Studio notes');
  await click('#canvas-start button');
  assert.equal(await page.locator('[data-block]').count(), 12);
  await click('[data-block=heading]');
  await mail.getByText('Your headline').fill('A <shared> heading');
  await click('[data-action=add]');
  await click('[data-block=article]');
  const jpg = await readFile(new URL('../screenshots/46.jpg', import.meta.url));
  await page.setInputFiles('[data-upload]', { name: 'studio.jpg', mimeType: 'image/jpeg', buffer: jpg });
  await page.getByText('Restore', { exact: true }).waitFor();
  const title = 'Our studio & garden';
  const name = 'Studio <b>story</b>';
  assert.ok(await page.getByLabel('Link URL', { exact: true }).isVisible());
  await mail.getByText('Featured story').fill(title);
  await save(name);
  await click('[data-action=move-up]');
  await click('#undo');
  await click('#redo');
  await page.reload();
  await mail.getByText(title).waitFor();
  assert.deepEqual(await page.locator('#outline [data-section]').evaluateAll(nodes => nodes.map(n => n.dataset.section)), ['2', '1', '0']);
  await click('#delivery-open');
  assert.equal(await page.locator('#worker-download').count(), 0);
  const buffer = await download('#save-draft');
  const project = JSON.parse(buffer);
  assert.equal(project.version, 3);
  assert.equal(project.id, 'blank');
  assert.deepEqual(project.state.copies, ['heading', 'article']);
  assert.equal(Object.values(project.state.uploads)[0].data, jpg.toString('base64'));
  await page.keyboard.press('Escape');
  const pack = EmailPacks.blank;
  const { state } = EmailDelivery.restore(pack, project);
  const files = EmailCore.files(pack, state, EmailPacks.common);
  assert.match(files['index.html'], /A &lt;shared&gt; heading/);
  assert.doesNotMatch(files['index.html'], /Start with a block|data-field|data-section/);
  assert.ok((await download('#zip')).equals(Buffer.from(await EmailZip.create(files).arrayBuffer())));

  // The receiving design gets its own fields, image index, accent and footer.
  await page.selectOption('#pick', '47');
  await page.waitForFunction(() => document.querySelector('#field-brand')?.value === 'Westhaven');
  await library();
  assert.equal(await page.locator('#saved-blocks b').count(), 0);
  assert.match(await page.textContent('[data-reuse]'), /Studio <b>story<\/b>/);
  await click('[data-reuse]');
  await mail.getByText(title).waitFor();
  assert.equal(await page.locator('.asset img').getAttribute('src'), 'data:image/jpeg;base64,' + jpg.toString('base64'));
  await click('#outline [data-section="5"] [data-action=section]');
  await save('Westhaven only');
  await click('#bench-link');
  await click('#home-blank');
  await page.locator('#canvas-start').waitFor();
  await page.setViewportSize({ width: 320, height: 740 });
  await library();
  const scoped = page.locator('[data-reuse]').filter({ hasText: 'Westhaven only' });
  assert.ok(await scoped.isDisabled());
  assert.ok(await page.locator('#add-block').evaluate(el => el.scrollWidth <= el.clientWidth));
  await page.locator('[data-reuse]').filter({ hasText: name }).click();
  await page.getByText('Restore', { exact: true }).waitFor();
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  await library();
  page.once('dialog', d => d.accept());
  await page.getByRole('button', { name: 'Delete ' + name }).click();
  await page.locator('[data-reuse]').filter({ hasText: name }).waitFor({ state: 'detached' });
  await page.keyboard.press('Escape');
  await click('#delivery-open');
  page.once('dialog', d => d.accept());
  await page.setInputFiles('#draft-file', { name: 'blank.workbench.json', mimeType: 'application/json', buffer });
  await page.locator('#delivery').waitFor({ state: 'detached' });
  await page.setViewportSize({ width: 1366, height: 900 });
  await mail.getByText('A <shared> heading').waitFor();
  await mail.getByText(title).waitFor();
  assert.equal(await page.inputValue('#field-0'), 'Studio notes');
  assert.deepEqual(errors, []);
  console.log('Blank email, saved blocks, cross-template uploads, draft and ZIP exports passed.');
} finally {
  await browser.close();
}
