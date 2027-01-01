import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';

const screenshot = fileURLToPath(new URL('../../screenshots/01.jpg', import.meta.url));

export async function exerciseBrowser({ browser, origin, provider, audience, mediaPrefix, verify }) {
  assert.match(origin, /^http:\/\/127\.0\.0\.1:\d+$/);
  assert.match(mediaPrefix, /^http:\/\/127\.0\.0\.1(?::\d+)?\/.+\/$/);
  const mautic = provider === 'mautic';
  const operations = mautic ? ['images', 'template'] : ['audiences', 'images', 'template', 'campaign'];
  const endpoint = origin + '/api/provider';
  const errors = [];
  const context = await browser.newContext({ viewport: { width: 1366, height: 880 }, serviceWorkers: 'block' });
  try {
    await context.route('**/*', route => {
      const request = route.request();
      const url = new URL(request.url());
      if (request.method() === 'GET') {
        const asset = url.origin === origin && !url.pathname.startsWith('/api/');
        if (asset || url.href.startsWith(mediaPrefix)) return route.continue();
      } else if (request.method() === 'POST' && url.href === endpoint) {
        const data = request.postDataJSON();
        if (data.provider === provider && operations.includes(data.operation)
          && (data.operation !== 'campaign' || data.audience === audience)) return route.continue();
      }
      errors.push('Blocked unexpected browser request');
      return route.abort();
    });

    const page = await context.newPage();
    page.setDefaultTimeout(15000);
    page.on('pageerror', error => errors.push(error.message));
    const click = selector => page.locator(selector).click();
    const openSection = n => click(`#outline .block[data-section="${n}"] [data-action="section"]`);
    const restore = page.getByText('Restore', { exact: true });

    async function openPlatform() {
      await click('#delivery-open');
      await click('#platform-tab');
      await click(`[data-platform="${provider}"]`);
      await page.locator('#platform-form').waitFor();
    }

    async function save(operation, name) {
      await page.selectOption('#platform-operation', operation);
      if (name) await page.fill('#platform-name', name);
      if (operation === 'campaign') {
        await page.locator('#platform-audience:enabled').waitFor();
        assert.ok(await page.isDisabled('#platform-save'), 'Audience selection must be explicit');
        await page.selectOption('#platform-audience', audience);
      }
      const [response] = await Promise.all([
        page.waitForResponse(r => r.url() === endpoint && r.request().postDataJSON().operation === operation),
        click('#platform-save'),
      ]);
      const result = await response.json();
      assert.ok(response.ok(), `${provider} ${operation} failed: ${result.message}`);
      await page.locator('#platform-result.ok').waitFor();
      assert.ok(await page.isDisabled('#platform-save'), 'Duplicate save should be disabled');
      if (operation !== 'images') {
        assert.ok((await page.textContent('#platform-result')).includes(`ID ${result.id}.`));
      }
      const record = await verify(response.request().postDataJSON(), result);
      return { result, record };
    }

    async function switchDesign(id) {
      await page.keyboard.press('Escape');
      await page.selectOption('#pick', id);
      await page.waitForURL(origin + (id === 'account' ? '/#workbench' : '/#edit/' + id));
    }

    const brand = 'Local Studio';
    const subject = 'Local webinar & review';
    const link = 'https://example.test/register?ref=webinar&source=browser';
    await page.goto(origin + '/#edit/26');
    await page.fill('#field-brand', brand);
    await page.fill('#field-0', subject);
    await openSection(1);
    await page.fill('#field-10', link);
    await openSection(4);
    await page.locator('input[data-upload]').first().setInputFiles(screenshot);
    await restore.waitFor();
    await openPlatform();
    const { result: uploaded } = await save('images');
    assert.equal(uploaded.images.length, 3);
    assert.equal(uploaded.uploaded, 1, 'Only the replacement should be new after the catalog run');
    assert.match(uploaded.images[0].path, /custom-/);
    await click('#apply-images');
    assert.equal(await page.locator('.asset input[type="text"]').first().inputValue(), uploaded.images[0].url);
    await click('#undo');
    await restore.waitFor();

    // Repeat the text-only details block so image reuse remains independently testable.
    const original = 'Webinar logistics', copy = 'Follow-up workshop';
    await openSection(7);
    const heading = page.locator('#panel input[data-key]').first();
    await heading.fill(original);
    await click('#panel [data-action="duplicate"]');
    assert.equal(await heading.inputValue(), original);
    await heading.fill(copy);
    await openSection(7);
    assert.equal(await heading.inputValue(), original);

    await openPlatform();
    if (mautic) assert.equal(await page.locator('#platform-operation option[value="campaign"]').count(), 0);
    for (const operation of mautic ? ['template'] : ['template', 'campaign']) {
      const { result, record } = await save(operation, 'Webinar ' + operation);
      assert.equal(result.uploaded, 0);
      assert.deepEqual(result.images, uploaded.images);
      assert.ok(record.body.includes(brand) && record.body.includes(mautic ? link : link.replace('&', '&amp;')));
      for (const title of [original, copy]) assert.equal(record.body.split(title).length, 2, title);
      // listmonk stores marketing subjects on the campaign only.
      if (provider !== 'listmonk' || operation === 'campaign') assert.equal(record.subject, subject);
    }

    for (const id of ['10', '23', 'account']) {
      await switchDesign(id);
      const title = id === 'account' ? 'Account recovery' : 'Security notice ' + id;
      if (id === 'account') {
        await click('[data-action="tab"][data-value="sections"]');
        await page.selectOption('#message', '2');
      } else {
        await page.fill('#field-0', title);
      }
      await openPlatform();
      assert.equal(await page.locator('#platform-operation option[value="campaign"]').count(), 0);
      const { record } = await save('template', title);
      if (id === 'account') assert.match(record.subject, /Reset/);
      else assert.equal(record.subject, title);
      if (id === '23') assert.equal(record.body.match(/action_url/g)?.length, 2);
    }

    await switchDesign('1');
    await openPlatform();
    const { record } = await save(mautic ? 'template' : 'campaign', 'Restaurant backgrounds');
    assert.match(record.body, /v:(fill|image)/);
    assert.ok(record.body.includes('url(') && !record.body.includes('images/bg_'));
    assert.deepEqual(errors, []);
  } finally {
    await context.close();
  }
}
