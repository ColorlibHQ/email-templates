// Review the actual editor. No companion, credentials or email deliveries.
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
  const group = name => page.locator('#checks-list [data-group="' + name + '"]');
  const target = name => page.selectOption('#check-target', name);
  async function expand(name) {
    const details = group(name);
    if (!await details.evaluate(d => d.open)) await details.locator('summary').click();
  }
  await page.goto(url.href + '#edit/41');
  await mail.locator('[contenteditable]').first().waitFor();
  await click('#status');
  assert.equal(await page.inputValue('#check-target'), 'source');
  assert.equal(await group('edit').locator('.finding').count(), 2);
  await target('listmonk');
  assert.equal(await group('edit').locator('.finding').count(), 1);
  assert.match(await group('edit').textContent(), /Review both layouts/);
  assert.match(await group('supply').textContent(), /Join meeting.*action_url/s);
  await group('edit').locator('button').click();
  const urlInput = page.locator('#panel .editing-field input');
  assert.ok(await urlInput.evaluate(input => input === document.activeElement));
  await urlInput.fill('https://studio.example/designs');
  await click('#status');
  assert.equal(await group('edit').count(), 0);
  await expand('sizes');
  await group('sizes').locator('[data-action=size-section]').first().click();
  assert.ok(await page.isVisible('#panel [data-key]'));

  // The destination in the export dialog takes precedence over the review picker.
  await click('[data-action=tab][data-value=design]');
  await page.fill('#field-0', 'Design {offer}');
  await click('#delivery-open');
  await click('#platform-tab');
  await click('[data-platform=mautic]');
  await click('#platform-checks button');
  assert.equal(await page.inputValue('#check-target'), 'mautic');
  assert.equal(await page.textContent('#status'), 'Fix before export');
  assert.ok(await page.isEnabled('#zip'));
  await group('block').locator('[data-action=finding]').first().click();
  assert.equal(await page.evaluate(() => document.activeElement.id), 'field-0');
  await page.fill('#field-0', 'Design review');
  await click('#status');
  assert.equal(await group('block').count(), 0);

  await page.selectOption('#pick', '47');
  await page.waitForURL(/#edit\/47$/);
  await click('#outline [data-section="2"] [data-action=section]');
  await page.setInputFiles('[data-upload="6"]', {
    name: 'new.jpg', mimeType: 'image/jpeg', buffer: await readFile(new URL('../screenshots/47.jpg', import.meta.url)),
  });
  await page.locator('[data-action=original]').waitFor();
  await click('#status');
  await target('listmonk');
  await page.selectOption('#check-operation', 'campaign');
  assert.match(await group('handled').textContent(), /UnsubscribeURL/);
  await expand('review');
  const decorative = page.locator('[data-action=decorative]');
  await decorative.click();
  assert.equal(await decorative.count(), 0);
  await click('#undo');
  assert.equal(await decorative.count(), 1);
  await click('#redo');
  assert.equal(await decorative.count(), 0);
  await mail.locator('img[data-field="6"][alt=""]').waitFor();

  await click('[data-action=add]');
  await click('[data-block=columns]');
  await click('.block-style summary');
  assert.equal(await page.locator('.block-contrast .contrast-low').count(), 0);
  await page.fill('[data-hex=accent]', '#cccccc');
  await page.locator('[data-contrast=Link].contrast-low').waitFor();
  await click('#status');
  await expand('contrast');
  const fix = page.locator('[data-action=fix-color]');
  await fix.locator('..').locator('[data-action=finding]').click();
  assert.equal(await page.evaluate(() => document.activeElement.dataset.contrast), 'Link');
  await click('#status');
  await expand('contrast');
  const suggestion = (await fix.textContent()).match(/#[a-f0-9]{6}/i)[0].toLowerCase();
  await fix.click();
  assert.equal(await fix.count(), 0);
  await click('#undo');
  assert.equal(await fix.count(), 1);
  await click('#redo');
  assert.equal(await fix.count(), 0);
  await page.reload();
  await click('[data-action=format][data-value=html]');
  const html = await page.textContent('#code');
  assert.ok(html.toLowerCase().includes(suggestion));
  assert.doesNotMatch(html, /data-contrast|data-inline|finding|preview-alt/);
  await page.setViewportSize({ width: 320, height: 740 });
  await click('[data-action=tab][data-value=checks]');
  await target('mautic');
  assert.equal(await page.locator('#check-operation option[value=campaign]').count(), 0);
  await page.selectOption('#check-operation', 'images');
  assert.match(await group('review').textContent(), /public on Mautic/);
  assert.equal(await group('edit').count(), 0);
  assert.equal(await page.locator('#checks-list .check-size').count(), 0);
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  assert.deepEqual(errors, []);
  console.log('Destination checks, field navigation, decorative images, color fixes and exported styles passed.');
} finally {
  await browser.close();
}
