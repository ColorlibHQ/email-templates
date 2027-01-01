// Static gallery and Workbench smoke test in Chrome, locally or on Pages.
// Point GALLERY_URL at the dev server to exercise HTTP instead of file://.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';
import '../gallery/catalog.js';
import '../gallery/core.js';
import '../gallery/zip.js';
import '../gallery/packs/common.js';

const url = process.env.GALLERY_URL || new URL('../index.html', import.meta.url).href;
const browser = await chromium.launch({ channel: 'chrome' });
const page = await browser.newPage({ viewport: { width: 1366, height: 900 }, serviceWorkers: 'block' });
page.setDefaultTimeout(process.env.GALLERY_URL ? 20000 : 10000);
const errors = [];
page.on('pageerror', error => errors.push(error.message));
page.on('console', msg => { if (msg.type() === 'error') errors.push(msg.text().slice(0, 180)); });
const base = new URL('./', url);
await page.context().route('**/*', route => {
  const request = new URL(route.request().url());
  if (['http:', 'https:'].includes(request.protocol) &&
      (request.origin !== base.origin || !request.pathname.startsWith(base.pathname) || route.request().method() !== 'GET')) {
    errors.push('Unexpected request to ' + request.origin + request.pathname);
    return route.abort();
  }
  return route.continue();
});
const click = selector => page.locator(selector).click();
const fill = (selector, value) => page.locator(selector).fill(value);
const tab = name => click('[data-action="tab"][data-value="' + name + '"]');
const input = selector => page.locator(selector).inputValue();
async function save(selector, expected, id) {
  const waiting = page.waitForEvent('download');
  await click(selector);
  const download = await waiting.catch(async error => { console.log(expected, errors, await page.locator('#notice').textContent(),page.url()); throw error; });
  assert.equal(download.suggestedFilename(), expected);
  assert.equal(await download.failure(), null);
  if (id) {
    await import('../gallery/packs/' + id + '.js');
    const pack = EmailPacks[id];
    const files = EmailCore.files(pack, EmailCore.draft(pack), EmailPacks.common);
    const archive = Buffer.from(await EmailZip.create(files).arrayBuffer());
    assert.ok(archive.equals(await readFile(await download.path())), expected + ' differs from the checkout');
  }
  await download.delete();
}
async function fits() {
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'Horizontal overflow');
}
try {
  const response = await page.goto(url);
  assert.ok(response?.ok(), 'Could not load ' + url);
  assert.equal(await page.locator('meta[name="local-workbench"]').count(), 0);
  assert.equal(await page.locator('.card').count(), EmailCatalog.length);
  await fill('#search', 'Forgot password');
  assert.equal(await page.locator('.card').count(), 1);
  for (const [id, query] of [
    [33, 'survey reminder'], [34, 'one time password'], [35, 'invoice issued'], [36, 'employee newsletter'],
    [37, 'event rsvp'], [38, 'course launch'], [39, 'refund confirmation'], [40, 'service incident'],
    [41, 'online meeting reminder'], [42, 'classroom newsletter'], [42, 'preschool newsletter'],
    [43, 'fundraising appeal'], [44, 'event ticket confirmation'],
    [45, 'interview invitation'], [46, 'hoa newsletter'], [47, 'real estate market update'], [48, 'payment confirmation'],
  ]) {
    await fill('#search', query);
    assert.equal(await page.locator('.shot').count(), 1);
    assert.equal(await page.locator('.shot').getAttribute('href'), '#preview/' + id);
  }
  // The broader phrase also matches the in-person appointment reminder.
  await fill('#search', 'meeting reminder');
  assert.equal(await page.locator('.shot').first().getAttribute('href'), '#preview/41');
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
  await save('#preview-zip', 'template-01.zip', 1);
  await page.keyboard.press('Escape');
  await page.locator('#preview').waitFor({ state: 'hidden' });
  // Chrome throttles bursts of downloads. Pace this batch of user clicks.
  for (const { id } of EmailCatalog) {
    await page.waitForTimeout(140);
    await save('[data-zip="' + id + '"]', 'template-' + String(id).padStart(2, '0') + '.zip', id);
  }
  console.log(`Gallery search, category and preview passed. All ${EmailCatalog.length} individual ZIPs match the checkout.`);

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
  for (const { id } of EmailCatalog.filter(t => t.id >= 33)) {
    const pack = EmailPacks[id];
    await page.selectOption('#pick', String(id));
    await page.locator('#field-brand').waitFor();
    await page.waitForFunction(brand => document.querySelector('#field-brand')?.value === brand, pack.brand);
    await fill('#field-brand', 'Maple & Co');
    await click('[data-action="width"][data-value="mobile"]');
    await page.waitForFunction(() => {
      const doc = document.querySelector('#mail')?.contentDocument;
      return doc?.body?.textContent.includes('Maple & Co') && doc.documentElement.scrollWidth <= doc.documentElement.clientWidth &&
        [...doc.images].every(img => img.naturalWidth);
    });
    if (id === 34) {
      assert.equal(await page.frameLocator('#mail').locator('.digits div').textContent(), EmailCore.sampleCode);
      await tab('sections');
      assert.ok(await page.locator('[data-section="' + pack.otpSection + '"] [data-action="toggle"]').isDisabled());
      await click('[data-action="format"][data-value="text"]');
      const plain = await page.textContent('#code');
      assert.ok(plain.includes('{{otp_code}}') && !plain.includes(EmailCore.sampleCode));
    }
    const sample = { 41: 'Starting soon', 42: 'Preschool news', 45: 'Portfolio review' }[id];
    if (sample) {
      assert.equal(await input('#preset'), '0');
      await page.selectOption('#preset', '1');
      await page.frameLocator('#mail').getByText(sample, { exact: true }).waitFor();
      await click('#undo');
      assert.equal(await input('#preset'), '0');
      await click('#redo');
      await page.reload();
      assert.equal(await input('#preset'), '1');
      assert.equal(await input('#field-brand'), 'Maple & Co');
      await click('[data-action="format"][data-value="text"]');
      assert.ok((await page.textContent('#code')).includes(sample));
    }
    if (id === 40) {
      assert.equal(await input('#preset'), '0');
      await page.selectOption('#preset', '1');
      await page.frameLocator('#mail').getByText('Monitoring', { exact: true }).waitFor();
      await page.selectOption('#preset', '2');
      await page.frameLocator('#mail').getByText('Resolved', { exact: true }).waitFor();
      await click('#undo');
      assert.equal(await input('#preset'), '1');
      await click('#redo');
      await page.reload();
      assert.equal(await input('#preset'), '2');
      assert.equal(await input('#field-brand'), 'Maple & Co');
      await fill('#field-0', 'Our own incident title');
      assert.equal(await input('#preset'), '-1');
      page.once('dialog', dialog => dialog.dismiss());
      await page.selectOption('#preset', '0');
      assert.equal(await input('#field-0'), 'Our own incident title');
      assert.equal(await input('#preset'), '-1');
      page.once('dialog', dialog => dialog.accept());
      await page.selectOption('#preset', '2');
      await click('[data-action="format"][data-value="text"]');
      const text = await page.textContent('#code');
      assert.match(text, /This is our final update/);
      assert.doesNotMatch(text, /Next update by|Investigating|Monitoring/);
    }
    if (id === 48) {
      await tab('sections');
      await click('[data-section="' + pack.sections.indexOf('Payment details') + '"] [data-action="toggle"]');
      await click('[data-action="format"][data-value="text"]');
      const plain = await page.textContent('#code');
      assert.match(plain, /View receipt/);
      assert.doesNotMatch(plain, /Willow Press|585\.00|3816|2084/);
    }
    await save('#zip', 'template-' + id + '-custom.zip');
  }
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

  await page.reload();
  await page.waitForURL(/#workbench$/);
  await click('#delivery-open');
  assert.ok(await page.isVisible('#setup') && await page.isHidden('#send-test'));
  await click('#platform-tab');
  for (const provider of ['plunk', 'listmonk', 'mautic']) {
    await click('[data-platform="' + provider + '"]');
    assert.ok(await page.isVisible('#connect-platform') && await page.isHidden('#platform-form'));
  }
  await page.keyboard.press('Escape');
  console.log('Direct Workbench load passed. Mail and platform actions require the local companion.');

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
