// Static site only. Fail if a disabled image leaks a request, even on Pages.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { chromium } from 'playwright-core';

const url = new URL(process.env.GALLERY_URL || new URL('../index.html', import.meta.url));
const browser = await chromium.launch({ channel: 'chrome' });
try {
  const page = await browser.newPage({ viewport: { width: 1400, height: 900 }, serviceWorkers: 'block' });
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
  const menu = page.locator('#preview-settings');
  const trigger = page.getByRole('button', { name: 'Preview options', exact: true });
  const toggle = name => menu.locator('input[name="' + name + '"]').check();
  const alt = mail.locator('.preview-alt[data-field="15"]');
  async function download(selector) {
    const downloading = page.waitForEvent('download');
    await click(selector);
    const file = await downloading;
    const bytes = await readFile(await file.path());
    await file.delete();
    return bytes;
  }
  async function draft() {
    await click('#delivery-open');
    const data = await download('#save-draft');
    await page.keyboard.press('Escape');
    return data;
  }

  await page.goto(url.href + '#edit/1');
  await mail.locator('img[alt="Healthy Foods"]').waitFor();
  const original = await download('#zip');
  const project = await draft();
  const subject = await page.inputValue('#field-0');
  const preheader = await page.inputValue('#field-1');
  await trigger.focus();
  await page.keyboard.press('Enter');
  await page.keyboard.press('Tab');
  await page.keyboard.press('Space');
  await alt.waitFor();
  assert.equal(await alt.textContent(), 'Healthy Foods');
  await toggle('systemFonts');
  await toggle('inbox');
  await page.keyboard.press('Escape');
  await menu.waitFor({ state: 'hidden' });
  assert.equal(await page.evaluate(() => document.activeElement.id), 'preview-options');
  await page.waitForFunction(() => {
    const title = document.querySelector('#mail').contentDocument.querySelector('[data-inline]');
    return title && getComputedStyle(title).fontFamily.includes('system-ui');
  });
  assert.equal(await mail.locator('img, [background]').count(), 0);
  assert.doesNotMatch(await page.getAttribute('#mail', 'srcdoc'), /data:image|url\(|images\//i);
  assert.equal(await page.textContent('#sample-sender'), await page.inputValue('#field-brand'));
  assert.equal(await page.textContent('#mail-title'), subject);
  assert.equal(await page.textContent('#mail-preview'), preheader);
  assert.ok(await page.isDisabled('#undo'));
  await trigger.click();
  await click('[data-sample="long"]');
  await page.keyboard.press('Escape');
  const sample = await page.textContent('#sample-sender');
  assert.ok(sample.length > 40);
  await mail.locator('body').filter({ hasText: sample }).waitFor();
  assert.equal(await mail.locator('[contenteditable]').count(), 0);
  assert.ok(await page.isDisabled('#mail-title'));
  assert.ok((await page.textContent('#mail-title')).includes(sample));
  assert.equal(await page.inputValue('#field-brand'), 'RestoBar');
  assert.ok(original.equals(await download('#zip')), 'A preview setting changed the ZIP');
  assert.ok(project.equals(await draft()), 'A preview setting changed the draft');
  await click('[data-action="format"][data-value="html"]');
  assert.ok(await page.isHidden('#preview-tools'));
  assert.match(await page.textContent('#code'), /images\/bg_1\.jpg/);
  assert.doesNotMatch(await page.textContent('#code'), /preview-alt|inbox-sample/);
  assert.ok(!(await page.textContent('#code')).includes(sample));
  await click('[data-action="format"][data-value="preview"]');
  await trigger.click();
  await click('[data-sample=""]');
  await page.keyboard.press('Escape');
  await mail.locator('[contenteditable]').first().waitFor();
  assert.equal(await page.textContent('#mail-title'), subject);
  assert.ok(await page.isEnabled('#mail-title'));

  // Exercise both the inspector thumbnail and the preview's CSS backgrounds.
  await click('#outline [data-section="1"] [data-action="section"]');
  await page.fill('#field-4', 'https://preview.invalid/background.jpg');
  await page.locator('#field-4').blur();
  await alt.click();
  await page.fill('#field-15', 'https://preview.invalid/photo.png');
  await page.fill('#field-16', 'Lunch <menu> & drinks');
  await alt.filter({ hasText: 'Lunch <menu> & drinks' }).waitFor();
  assert.equal(await alt.locator('*').count(), 0);
  assert.equal(await page.locator('#panel .asset img').count(), 0);
  assert.doesNotMatch(await page.getAttribute('#mail', 'srcdoc'), /preview\.invalid|url\(/i);
  await click('[data-action="format"][data-value="html"]');
  assert.match(await page.textContent('#code'), /preview\.invalid\/background\.jpg/);
  assert.match(await page.textContent('#code'), /preview\.invalid\/photo\.png/);

  await page.selectOption('#pick', 'account');
  await page.waitForSelector('#headings');
  await page.fill('#field-brand', 'Studio & Co');
  await page.setViewportSize({ width: 320, height: 680 });
  await click('#jump');
  await trigger.click();
  assert.equal(await menu.locator('input:checked').count(), 0);
  assert.ok(await menu.evaluate(el => {
    const r = el.getBoundingClientRect();
    return r.left >= 0 && r.top >= 0 && r.bottom <= innerHeight && r.right <= innerWidth;
  }));
  await toggle('inbox');
  assert.equal(await page.textContent('#sample-sender'), 'Studio & Co');
  assert.match(await page.textContent('#mail-title'), /Studio & Co/);
  await click('[data-sample="missing"]');
  assert.equal(await page.textContent('#sample-sender'), 'No sender name');
  assert.ok(await page.isDisabled('#sample-sender'));
  assert.doesNotMatch(await page.textContent('#mail-title'), /Studio & Co/);
  assert.match(await page.textContent('#render-info'), /Missing brand/);
  assert.equal(await page.inputValue('#field-brand'), 'Studio & Co');
  await page.waitForFunction(() => {
    const doc = document.querySelector('#mail').contentDocument;
    return doc?.querySelector('[data-field="brand"]')?.textContent === '';
  });
  await click('#preview-reset');
  assert.match(await page.textContent('#mail-title'), /Studio & Co/);
  assert.ok(await page.isEnabled('#mail-title'));
  assert.ok(await page.isHidden('#sample-sender'));
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  assert.deepEqual(errors, []);
  console.log('Image blocking, alt text, fonts, inbox and brand samples, and unchanged exports passed.');
} finally {
  await browser.close();
}
