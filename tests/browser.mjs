// Optional real-browser smoke test. Run with npm run test:browser and local Chrome.
// Point GALLERY_URL at the dev server to exercise HTTP instead of file://.
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';
import '../gallery/catalog.js';

const url = process.env.GALLERY_URL || new URL('../index.html', import.meta.url).href;
const browser = await chromium.launch({ channel: 'chrome' });
const page = await browser.newPage({ viewport: { width: 1366, height: 900 } });
page.setDefaultTimeout(5000);
const errors = [];
page.on('pageerror', error => errors.push(error.message));
page.on('console', msg => { if (msg.type() === 'error') errors.push(msg.text().slice(0, 180)); });
await page.route('**/*', route => {
  const request = new URL(route.request().url());
  if (['http:', 'https:'].includes(request.protocol) && request.origin !== new URL(url).origin) {
    errors.push('Unexpected request to ' + request.origin);
    return route.abort();
  }
  return route.continue();
});
const click = selector => page.locator(selector).click();
const fill = (selector, value) => page.locator(selector).fill(value);
const tab = name => click('[data-action="tab"][data-value="' + name + '"]');
const input = selector => page.locator(selector).inputValue();
async function save(selector, expected) {
  const waiting = page.waitForEvent('download');
  await click(selector);
  const download = await waiting.catch(async error => { console.log(expected, errors, await page.locator('#notice').textContent(),page.url()); throw error; });
  assert.equal(download.suggestedFilename(), expected);
  assert.equal(await download.failure(), null);
  await download.delete();
}
async function fits() {
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'Horizontal overflow');
}
try {
  await page.goto(url);
  assert.equal(await page.locator('.card').count(), EmailCatalog.length);
  await fill('#search', 'Password');
  assert.equal(await page.locator('.card').count(), 1);
  await fill('#search', 'not-a-real-name');
  await click('#clear');
  await click('[data-cat="5"]');
  assert.equal(await page.locator('.card').count(), EmailCatalog.filter(t => t.category === 'Events').length);
  await click('[data-cat="0"]');
  await page.selectOption('#sort', 'id');
  await click('.shot[href="#preview/1"]');
  await click('#preview [data-width="mobile"]');
  await page.waitForFunction(() => {
    const iframe = document.querySelector('#preview iframe');
    const images = [...(iframe.contentDocument?.images || [])];
    return iframe.offsetWidth === 375 && images.length > 0 && images.every(img => img.naturalWidth);
  });
  await save('#preview-zip', 'template-01.zip');
  await page.keyboard.press('Escape');
  await page.locator('#preview').waitFor({ state: 'hidden' });
  // Chrome throttles bursts of downloads. Pace this batch of user clicks.
  for (const { id } of EmailCatalog) {
    await page.waitForTimeout(140);
    await save('[data-zip="' + id + '"]', 'template-' + String(id).padStart(2, '0') + '.zip');
  }
  console.log('Gallery search, category, preview and all individual downloads passed.');

  await click('.custom[href="#edit/1"]');
  await fill('#field-brand', 'South & West');
  await fill('#hex', '#195c36');
  await page.waitForFunction(() => document.querySelector('#mail')?.contentDocument?.body?.textContent.includes('South & West'));
  await page.frameLocator('#mail').locator('[data-section="1"]').click();
  await fill('#panel textarea:first-of-type >> nth=0', 'The weekly menu');
  await page.locator('input[data-upload]').first().setInputFiles(fileURLToPath(new URL('../screenshots/01.jpg', import.meta.url)));
  await page.getByText('Restore', { exact: true }).waitFor();
  await click('[data-action="list"]');
  await click('[data-section="1"] [data-action="down"]');
  await click('[data-section="0"] [data-action="toggle"]');
  await click('#undo');
  await click('#redo');
  assert.ok(await page.locator('.block.off').count() === 1);
  await tab('checks');
  await page.locator('#panel input').first().fill('https://example.org/menu?a=1&b=2');
  await click('[data-action="format"][data-value="html"]');
  const html = await page.textContent('#code');
  assert.ok(html.includes('The weekly menu') && html.includes('images/custom-') && html.includes('#195c36'));
  assert.ok(html.includes('https://example.org/menu?a=1&amp;b=2'));
  assert.ok(!html.includes('data-section') && !html.includes('data:image') && !html.includes('__dev-reload'));
  await save('#zip', 'template-01-custom.zip');
  await page.reload();
  assert.equal(await input('#field-brand'), 'South & West');
  await page.selectOption('#pick', 'account');
  await page.selectOption('#destination', 'postmark');
  await fill('#field-brand', 'Acme');
  await tab('sections');
  await page.selectOption('#message', '2');
  await fill('#field-headline', 'New password for [brand]');
  await click('[data-action="format"][data-value="mjml"]');
  assert.match(await page.textContent('#code'), /New password for Acme/);
  assert.match(await page.textContent('#code'), /\{\{action_url\}\}/);
  await save('#zip', 'account-kit-postmark.zip');
  await tab('design');
  await page.selectOption('#destination', 'supabase');
  await save('#zip', 'account-kit-supabase.zip');
  console.log('Editing, local images, history, refresh recovery, exports and both kit formats passed.');

  for (const width of [320, 390, 768, 1024, 1440]) {
    await page.setViewportSize({ width, height: 800 });
    await click('#browse');
    await page.locator('.cards').waitFor();
    await fits();
    await click('.custom[href="#edit/21"]');
    await page.locator('#field-brand').waitFor();
    await fits();
    if (width <= 760) await click('#jump');
    await click('[data-action="width"][data-value="mobile"]');
    await click('[data-action="format"][data-value="text"]');
    await fits();
  }
  assert.deepEqual(errors, []);
  console.log('Mobile and desktop layouts passed without browser errors or third-party requests.');
} finally {
  await browser.close();
}
