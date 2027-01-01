// Transfer a real static draft to a private server with stub transports.
// No environment credentials, external web requests or outgoing messages.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { chromium } from 'playwright-core';
import { workbenchServer } from '../scripts/workbench.mjs';

const sent = [];
function fake(name) {
  return {
    ready: true, hint: '', from: 'test@example.test', to: 'me@example.test',
    async send(message) {
      sent.push({ name, message });
      return 'Captured ' + name;
    },
  };
}

const server = workbenchServer({ mailpit: fake('mailpit'), smtp: fake('smtp'), cloudflare: fake('cloudflare') }, {});
const browser = await chromium.launch({ channel: 'chrome' });
try {
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const local = 'http://127.0.0.1:' + server.address().port;
  const page = await browser.newPage({ viewport: { width: 375, height: 720 } });
  page.setDefaultTimeout(5000);
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  await page.route('**/*', route => {
    const url = new URL(route.request().url());
    if (['http:', 'https:'].includes(url.protocol) && url.origin !== local) {
      errors.push(url.origin);
      return route.abort();
    }
    return route.continue();
  });
  const click = selector => page.locator(selector).click();
  async function download(selector, name) {
    const promise = page.waitForEvent('download');
    await click(selector);
    const file = await promise;
    assert.equal(file.suggestedFilename(), name);
    const data = await readFile(await file.path());
    await file.delete();
    return data;
  }
  await page.goto(new URL('../index.html#workbench', import.meta.url).href);
  await page.fill('#field-brand', 'Red Pine');
  await page.selectOption('#destination', 'cloudflare');
  await click('[data-action="tab"][data-value="sections"]');
  await page.selectOption('#message', '2');
  await page.fill('#field-subject', 'New password for [brand]');
  const zip = await download('#zip', 'cloudflare-account.zip');
  for (const part of ['worker.js', 'wrangler.jsonc', 'New password for Red Pine', 'magic-link', 'LICENSE-MIT']) {
    assert.ok(zip.includes(part), part);
  }
  await click('#delivery-open');
  assert.equal(await page.locator('#send-test').isVisible(), false);
  assert.ok(await page.locator('#setup').isVisible());
  const draft = await download('#save-draft', 'account.workbench.json');
  assert.equal(JSON.parse(draft).message, 2);

  await page.goto(local + '/#edit/1');
  await click('#delivery-open');
  await click('[data-provider="cloudflare"]');
  assert.equal(await page.locator('#send-test').isVisible(), false);
  assert.equal(await page.locator('#worker-download').count(), 0);
  page.once('dialog', d => d.accept());
  await page.locator('#draft-file').setInputFiles({ name: 'account.workbench.json', mimeType: 'application/json', buffer: draft });
  await page.waitForURL(local + '/#workbench');
  await page.waitForSelector('#field-brand');
  assert.equal(await page.inputValue('#field-brand'), 'Red Pine');
  await page.reload();
  await click('#delivery-open');
  assert.equal(sent.length, 0);
  for (const name of ['cloudflare', 'mailpit', 'smtp']) {
    if (sent.length) await page.waitForTimeout(2100);
    await click('[data-provider="' + name + '"]');
    await click('#send-test');
    await page.waitForSelector('#test-result.ok');
    assert.equal(sent.at(-1).name, name);
    assert.equal(sent.at(-1).message.key, 'recovery');
    assert.equal(sent.at(-1).message.subject, '[Test] New password for Red Pine');
  }
  assert.equal(sent.length, 3);
  await page.keyboard.press('Escape');
  await page.selectOption('#pick', '10');
  await page.waitForURL(local + '/#edit/10');
  const subject = await page.inputValue('#field-0');
  await page.fill('#field-0', '');
  await click('#delivery-open');
  for (const id of ['cloudflare', 'mailpit', 'smtp']) {
    await click('[data-provider="' + id + '"]');
    assert.ok(await page.isDisabled('#send-test'));
  }
  assert.ok(await page.isDisabled('#worker-download'));
  assert.ok(await page.isEnabled('#save-draft'));
  await click('#worker-checks button');
  assert.equal(await page.inputValue('#check-target'), 'worker');
  await click('[data-group=block] [data-action=finding]');
  await page.fill('#field-0', subject);
  assert.equal(sent.length, 3);
  await click('#delivery-open');
  const template = await download('#worker-download', 'cloudflare-10.zip');
  assert.ok(template.includes('cid:image-0@workbench.invalid'));
  await page.keyboard.press('Escape');
  await page.selectOption('#pick', '34');
  await page.waitForURL(local + '/#edit/34');
  await page.waitForFunction(() => document.querySelector('#field-brand')?.value === 'Relay');
  await click('#delivery-open');
  const otp = await download('#worker-download', 'cloudflare-34.zip');
  assert.ok(otp.includes('{{otp_code}}') && !otp.includes(EmailCore.sampleCode));
  await page.waitForTimeout(2100);
  await click('[data-provider="cloudflare"]');
  await click('#send-test');
  await page.waitForSelector('#test-result.ok');
  const message = sent.at(-1).message;
  assert.equal(message.key, 'template-34');
  assert.ok(message.html.includes(EmailCore.sampleCode) && message.text.includes(EmailCore.sampleCode));
  assert.doesNotMatch(message.subject + message.html + message.text, /otp_code|action_url/);
  for (const width of [320, 390, 768, 1366]) {
    await page.setViewportSize({ width, height: 720 });
    assert.ok(await page.locator('#delivery').evaluate(el => el.scrollWidth <= el.clientWidth));
  }
  await page.keyboard.press('Escape');
  await page.selectOption('#pick', 'blank');
  await page.locator('#canvas-start').waitFor();
  await page.fill('#field-0', 'Studio news');
  await click('[data-action=add]');
  await click('[data-block=article]');
  await click('#delivery-open');
  await click('[data-provider=cloudflare]');
  assert.ok(await page.isHidden('#send-test'));
  assert.equal(await page.locator('#worker-download').count(), 0);
  for (const name of ['mailpit', 'smtp']) {
    await page.waitForTimeout(2100); // Server retry limit.
    await click('[data-provider="' + name + '"]');
    await click('#send-test');
    await page.waitForSelector('#test-result.ok');
    const sentTest = sent.at(-1);
    assert.equal(sentTest.name, name);
    assert.equal(sentTest.message.subject, '[Test] Studio news');
    assert.equal(sentTest.message.attachments[0].filename, 'workbench-photo.jpg');
    assert.match(sentTest.message.text, /Featured story/);
  }
  assert.deepEqual(errors, []);
  console.log('Offline Worker exports, portable drafts and all three local test flows passed.');
} finally {
  server.close();
  await browser.close();
}
