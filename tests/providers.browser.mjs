// Playwright end-to-end coverage with stub provider APIs. Never read credentials.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';
import { createProviders } from '../scripts/providers.mjs';
import { workbenchServer } from '../scripts/workbench.mjs';

const calls = [];
const mautic = [];
async function providerAPI(url, { method, body }) {
  const path = new URL(url).pathname;
  calls.push({ path, method, body });
  if (path === '/uploads/image' || path === '/api/media') {
    const file = body.get(path === '/api/media' ? 'file' : 'image');
    assert.ok(file.size && file.type === 'image/jpeg');
    return Response.json({ url: 'https://assets.example.test/' + file.name });
  }
  if (path === '/api/files/images/new') {
    const file = body.get('file');
    return Response.json({ file: { link: 'https://assets.example.test/' + file.name } });
  }
  if (path === '/api/emails/new') {
    const data = JSON.parse(body);
    if (data.name === 'Invalid template') return Response.json({ errors: [{ message: 'private' }] });
    const email = { ...data, id: 97 + mautic.length };
    mautic.push(email);
    return Response.json({ email }, { status: 201 });
  }
  if (path === '/api/emails/' + mautic.at(-1)?.id && method === 'GET') return Response.json({ email: mautic.at(-1) });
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
  MAUTIC_URL: 'https://mautic.example.test', MAUTIC_ACCESS_TOKEN: 'private-mautic',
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
  const operations = [];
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
    if (route.request().method() === 'POST') {
      if (url.pathname !== '/api/provider') {
        errors.push('Unexpected request to ' + url.pathname);
        return route.abort();
      }
      const body = route.request().postDataJSON();
      if (body.provider === 'mautic') operations.push(body.operation);
    }
    return route.continue();
  });
  const click = selector => page.locator(selector).click();
  async function platforms() {
    await click('#delivery-open');
    await click('#platform-tab');
  }
  const selectMautic = () => click('[data-platform="mautic"]');
  async function checkMautic(actions) {
    assert.deepEqual(await page.locator('#platform-operation option').evaluateAll(rows => rows.map(row => row.value)), actions);
    assert.equal(await page.locator('#platform-audience option').count(), 0);
    assert.ok(await page.isHidden('#audience-field') && await page.isHidden('#send-test'));
    assert.equal(await page.locator('#platforms input[type=password]').count(), 0);
  }
  async function fits() {
    for (const width of [320, 390, 768, 1366]) {
      await page.setViewportSize({ width, height: 800 });
      assert.ok(await page.locator('#delivery,#platforms').evaluateAll(nodes =>
        nodes.every(el => el.scrollWidth <= el.clientWidth)));
    }
  }
  async function save() {
    await click('#platform-save');
    await page.waitForSelector('#platform-result.ok,#platform-result.problem');
    assert.equal(await page.locator('#platform-result').getAttribute('class'), 'ok', await page.textContent('#platform-result'));
  }
  await page.goto(new URL('../index.html#edit/26', import.meta.url).href);
  await page.fill('#field-brand', 'Spring Workshop');
  await platforms();
  await selectMautic();
  await checkMautic(['template', 'images']);
  const hint = await page.textContent('#connect-hint');
  for (const key of ['MAUTIC_URL', 'MAUTIC_USER', 'MAUTIC_PASSWORD', 'MAUTIC_ACCESS_TOKEN']) assert.ok(hint.includes(key));
  assert.match(hint, /public even if the email stays unpublished/);
  assert.match(await page.getAttribute('#platform-help', 'href'), /#mautic$/);
  assert.ok(await page.isDisabled('#platform-save'));
  await fits();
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
  // An authored Mautic tag blocks only the affected export. The dialog
  // should take us back to the exact field without contacting any provider.
  const subject = await page.inputValue('#field-0');
  await page.fill('#field-0', 'Workshop {offer}');
  await platforms();
  await selectMautic();
  assert.ok(await page.isDisabled('#platform-save'));
  assert.ok(await page.isEnabled('#platform-download'));
  await page.selectOption('#platform-operation', 'images');
  assert.ok(await page.isEnabled('#platform-save'));
  await page.selectOption('#platform-operation', 'template');
  assert.ok(await page.isDisabled('#platform-save'));
  await click('[data-platform=listmonk]');
  assert.ok(await page.isEnabled('#platform-save'));
  await selectMautic();
  await click('#platform-checks button');
  await click('[data-group=block] [data-action=finding]');
  assert.equal(await page.evaluate(() => document.activeElement.id), 'field-0');
  await page.fill('#field-0', subject);
  assert.equal(calls.length, 0);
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
    await fits();
    // Switching away from an active campaign must clear its action and audience.
    await selectMautic();
    await checkMautic(['template', 'images']);
    assert.equal(await page.inputValue('#platform-operation'), 'template');
    assert.equal(await page.textContent('#platform-account'), 'mautic.example.test');
    assert.deepEqual(operations, []);
    await page.keyboard.press('Escape');
  }
  assert.equal(calls.filter(c => c.path === '/api/media').length, 3);

  await platforms();
  await selectMautic();
  assert.match(await page.textContent('#asset-note'), /public on Mautic even if the email stays unpublished/);
  await page.fill('#platform-name', ' ');
  assert.ok(await page.isDisabled('#platform-save'));
  await page.selectOption('#platform-operation', 'images');
  await save();
  assert.ok(await page.isVisible('#apply-images'));
  assert.match(await page.textContent('#platform-result'), /Uploaded 3/);
  await page.selectOption('#platform-operation', 'template');
  await page.fill('#platform-name', 'Invalid template');
  await click('#platform-save');
  await page.locator('#platform-result.problem').filter({ hasText: 'rejected' }).waitFor();
  await page.fill('#platform-name', 'Spring events');
  await save();
  assert.equal(mautic.at(-1).name, 'Spring events');
  assert.match(await page.textContent('#platform-result'), /Unpublished template email saved to Mautic.*97/);
  assert.match(await page.textContent('#platform-result'), /Channels → Emails/);
  assert.ok(await page.isDisabled('#platform-save'));
  await fits();
  await page.keyboard.press('Escape');

  await page.selectOption('#pick', 'account');
  await click('[data-action="tab"][data-value="sections"]');
  await page.selectOption('#message', '2');
  await platforms();
  assert.equal(await page.locator('#platform-operation option').count(), 1);
  await save();
  assert.match(JSON.parse(calls.at(-1).body).subject, /Reset/);
  await selectMautic();
  await checkMautic(['template']);
  assert.match(await page.textContent('#platform-note'), /\{action_url\} custom token/);
  await save();
  assert.match(mautic.at(-1).subject, /Reset/);
  assert.match(mautic.at(-1).customHtml, /\{action_url\}/);
  await page.keyboard.press('Escape');
  await page.selectOption('#pick', '34');
  await page.waitForURL(/#edit\/34$/);
  await platforms();
  await selectMautic();
  await checkMautic(['template']);
  assert.match(await page.textContent('#platform-note'), /\{otp_code\} custom token/);
  await save();
  assert.match(mautic.at(-1).customHtml, /\{otp_code\}/);
  assert.equal(calls.filter(c => c.path === '/api/files/images/new').length, 3);
  assert.ok(mautic.every(row => row.emailType === 'template' && row.isPublished === false && row.publicPreview === false));
  assert.ok(mautic.every(row => row.audience === undefined));
  assert.deepEqual(operations, ['images', 'template', 'template', 'template', 'template']);
  assert.deepEqual(errors, []);
  console.log('Plunk, listmonk and Mautic uploads, templates, audience restrictions and mobile layout passed.');
} finally {
  server.close();
  await browser.close();
}
