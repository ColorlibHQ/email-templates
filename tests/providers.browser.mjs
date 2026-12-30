// Playwright end-to-end coverage with stub provider APIs. Never read credentials.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';
import { createProviders } from '../scripts/providers.mjs';
import { workbenchServer } from '../scripts/workbench.mjs';

const calls = [];
async function providerAPI(url, { method, body }) {
  const path = new URL(url).pathname;
  calls.push({ path, method, body });
  if (path === '/uploads/image' || path === '/api/media') {
    const file = body.get(path === '/api/media' ? 'file' : 'image');
    assert.ok(file.size && file.type === 'image/jpeg');
    return Response.json({ url: 'https://assets.example.test/' + file.name });
  }
  if (path === '/segments') return Response.json([{ id: 'seg1', name: 'Spring' }]);
  if (path === '/api/lists') return Response.json({ data: { results: [{ id: 8, name: 'Meetups' }] } });
  if (path === '/api/templates' && method === 'GET') {
    assert.equal(new URL(url).search, '?no_body=true');
    return Response.json({ data: [{ id: 5, type: 'campaign', name: 'Workbench HTML' }] });
  }
  if (path === '/api/templates/5' && method === 'GET') {
    return Response.json({ data: { id: 5, type: 'campaign', body: '{{ template "content" . }}' } });
  }
  if (path === '/templates') return Response.json({ id: 'tpl-1' });
  if (path === '/campaigns') return Response.json({ success: true, data: { id: 'draft-1', status: 'DRAFT' } });
  if (path === '/api/templates') return Response.json({ data: { id: 7 } });
  if (path === '/api/campaigns') return Response.json({ data: { id: 11, lists: [{ id: 8 }], status: 'draft' } });
  throw new Error('Unexpected request');
}

const providers = createProviders({
  PLUNK_API_KEY: 'sk_private-example', PLUNK_FROM: 'news@example.test',
  LISTMONK_URL: 'https://listmonk.example.test', LISTMONK_USER: 'demo', LISTMONK_TOKEN: 'private-test',
}, providerAPI);
const server = workbenchServer({}, providers);
const browser = await chromium.launch({ channel: 'chrome' });
try {
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const local = 'http://127.0.0.1:' + server.address().port;
  const page = await browser.newPage({ viewport: { width: 1366, height: 900 } });
  page.setDefaultTimeout(5000);
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  await page.route('**/*', route => {
    const url = new URL(route.request().url());
    if (url.hostname === 'assets.example.test') {
      return route.fulfill({ path: fileURLToPath(new URL('../screenshots/01.jpg', import.meta.url)) });
    }
    if (['http:', 'https:'].includes(url.protocol) && url.origin !== local) {
      errors.push(url.origin);
      return route.abort();
    }
    return route.continue();
  });
  const click = selector => page.locator(selector).click();
  async function platforms() {
    await click('#delivery-open');
    await click('#platform-tab');
  }
  async function save() {
    await click('#platform-save');
    await page.waitForSelector('#platform-result.ok,#platform-result.problem');
    assert.equal(await page.locator('#platform-result').getAttribute('class'), 'ok', await page.textContent('#platform-result'));
  }
  await page.goto(new URL('../index.html#edit/26', import.meta.url).href);
  await page.fill('#field-brand', 'Spring Workshop');
  await platforms();
  assert.ok(await page.locator('#connect-platform').isVisible());
  assert.equal(await page.locator('#platform-form').isVisible(), false);
  const downloading = page.waitForEvent('download');
  await click('#platform-download');
  const draft = await downloading;
  const buffer = await readFile(await draft.path());
  await page.goto(local + '/#edit/25');
  await platforms();
  const choosing = page.waitForEvent('filechooser');
  await click('#platform-import');
  page.once('dialog', d => d.accept());
  await (await choosing).setFiles({ name: draft.suggestedFilename(), mimeType: 'application/json', buffer });
  await page.waitForURL(local + '/#edit/26');
  await page.waitForFunction(() => document.querySelector('#field-brand')?.value === 'Spring Workshop');
  await click('[data-action="tab"][data-value="sections"]');
  await click('[data-section="4"] [data-action="section"]');
  await page.locator('input[data-upload]').first().setInputFiles(fileURLToPath(new URL('../screenshots/01.jpg', import.meta.url)));
  await page.getByText('Restore', { exact: true }).waitFor();
  await platforms();
  assert.equal(calls.length, 0);
  await page.selectOption('#platform-operation', 'images');
  await save();
  assert.equal(calls.length, 3);
  assert.ok(calls[0].body.get('image').name.startsWith('custom-'));
  await click('#apply-images');
  assert.match(await page.locator('.asset input[type="text"]').first().inputValue(), /^https:\/\/assets\.example\.test\/custom-/);
  await click('#undo');
  await page.getByText('Restore', { exact: true }).waitFor();

  for (const id of ['plunk', 'listmonk']) {
    await platforms();
    await click('[data-platform="' + id + '"]');
    await page.fill('#platform-name', 'Spring invitations');
    await save();
    const template = JSON.parse(calls.at(-1).body);
    assert.equal(template.name, 'Spring invitations');
    assert.ok(template.body.includes('https://assets.example.test/custom-'));
    assert.equal(calls.filter(c => c.path === '/uploads/image').length, 3);
    await page.selectOption('#platform-operation', 'campaign');
    await page.waitForSelector('#platform-audience:enabled');
    assert.ok(await page.isDisabled('#platform-save'));
    await page.selectOption('#platform-audience', id === 'plunk' ? 'segment:seg1' : 'list:8');
    await save();
    const campaign = JSON.parse(calls.at(-1).body);
    if (id === 'plunk') assert.equal(campaign.segmentId, 'seg1');
    else assert.deepEqual(campaign.lists, [8]);
    for (const width of [320, 390, 768, 1366]) {
      await page.setViewportSize({ width, height: 800 });
      assert.ok(await page.locator('#delivery').evaluate(el => el.scrollWidth <= el.clientWidth));
    }
    await page.keyboard.press('Escape');
  }
  assert.equal(calls.filter(c => c.path === '/api/media').length, 3);
  await page.selectOption('#pick', 'account');
  await click('[data-action="tab"][data-value="sections"]');
  await page.selectOption('#message', '2');
  await platforms();
  assert.equal(await page.locator('#platform-operation option').count(), 1);
  await save();
  assert.match(JSON.parse(calls.at(-1).body).subject, /Reset/);
  assert.deepEqual(errors, []);
  console.log('Plunk and listmonk uploads, undo, templates, draft audiences and mobile layout passed.');
} finally {
  server.close();
  await browser.close();
}
