// Real browser edits for every design, against file:// or a Pages deployment.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';
import '../gallery/catalog.js';
import '../gallery/core.js';
import '../gallery/format.js';
import '../gallery/delivery.js';
import '../gallery/packs/common.js';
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
  const field = i => mail.locator('[data-field="' + i + '"]').first();
  const pick = i => click('[data-section="' + i + '"] [data-action="section"]');
  const download = async selector => {
    const waiting = page.waitForEvent('download');
    await click(selector);
    const file = await waiting;
    const bytes = await readFile(await file.path());
    await file.delete();
    return bytes;
  };
  await page.goto(url.href + '#workbench');
  await field('headline').click();
  assert.equal(await page.evaluate(() => document.activeElement.id), 'field-headline');
  for (const { id } of EmailCatalog) {
    await import('../gallery/packs/' + id + '.js');
    const base = EmailPacks[id];
    await page.selectOption('#pick', String(id));
    await page.waitForFunction(brand => document.querySelector('#field-brand')?.value === brand, base.brand);
    const index = base.fields.findIndex(f => f.type === 'copy' && EmailCore.repeatable(base, f.section));
    assert.notEqual(index, -1, 'Expected editable content in ' + id);
    const n = base.fields[index].section;
    const marker = 'Section ' + id + ' & <sample>';
    await field(index).fill(marker);
    assert.equal(await page.inputValue('#field-' + index), marker);
    await click('[data-canvas="duplicate"]');
    const state = EmailCore.duplicate(base, { ...EmailCore.draft(base), values: { [index]: marker } }, n);
    const copyIndex = EmailCore.expand(base, state).fields.findIndex(f => f.section === base.sections.length && f.type === 'copy');
    await field(copyIndex).filter({ hasText: marker }).waitFor();
    await field(copyIndex).fill('Independent ' + id);
    state.values[copyIndex] = 'Independent ' + id;
    assert.equal(await field(index).textContent(), marker);
    assert.equal(await page.inputValue('#field-' + copyIndex), state.values[copyIndex]);
    // Select actual copy, including headings in protected transactional sections.
    const editable = base.fields.findIndex((f, i) => EmailFormat.eligible(base, i));
    const label = EmailCore.valueOf(base, state, editable);
    await field(editable).evaluate(node => {
      node.scrollIntoView({ block: 'center' });
      node.focus();
      const range = document.createRange();
      range.selectNodeContents(node);
      getSelection().removeAllRanges();
      getSelection().addRange(range);
    });
    await click('#inline-toolbar [data-inline-action=bold]');
    state.marks = { [editable]: [{ start: 0, end: label.length, bold: true }] };
    assert.equal(await field(editable).locator('strong').textContent(), label);
    // Compare the editor's actual exports, including markup escaping and uploads.
    await click('[data-action="format"][data-value="html"]');
    const files = EmailCore.files(base, state, EmailPacks.common);
    assert.ok(await page.textContent('#code') === files['index.html'], 'HTML mismatch for ' + id);
    assert.doesNotMatch(files['index.html'], /data-inline|data-field=|contenteditable=|data-section=/);
    if ([1, 23, 34, 46, 47, 48].includes(id)) {
      const expected = Buffer.from(await EmailZip.create(files).arrayBuffer());
      assert.ok(expected.equals(await download('#zip')), 'Archive mismatch for ' + id);
    }
  }
  console.log('Direct editing, inline formatting, independent sections and HTML exports passed for ' + EmailCatalog.length + ' templates.');

  await page.selectOption('#pick', '47');
  await page.waitForURL(/#edit\/47$/);
  await click('[data-action="add"]');
  await click('[data-add="5"]');
  const copy = '#outline [data-section="8"]';
  await page.locator('#panel [value="28 Maple Avenue"]').fill('12 Harbor Street');
  await mail.getByText('12 Harbor Street').waitFor();
  await page.locator(copy + ' .grip').dragTo(page.locator('#outline [data-section="3"] .grip'));
  await page.waitForFunction(() => {
    const order = Array.from(document.querySelectorAll('#outline .block'), row => row.dataset.section);
    return order.indexOf('8') + 1 === order.indexOf('3');
  });
  await click('[data-action="remove"]');
  assert.equal(await page.locator(copy).count(), 0);
  await click('#undo');
  await mail.getByText('12 Harbor Street').waitFor();
  await page.reload();
  await mail.getByText('12 Harbor Street').waitFor();
  await click('[data-action="tab"][data-value="checks"]');
  await click('[data-action="locate"][data-value="17"]');
  assert.equal(await page.evaluate(() => document.activeElement.id), 'field-17');

  // Test edits to an added image, including a round trip via the portable draft.
  await mail.locator('[data-section="2"] img').click();
  assert.equal(await page.evaluate(() => document.activeElement.id), 'field-6');
  await click('[data-action="duplicate"]');
  const jpg = fileURLToPath(new URL('../screenshots/46.jpg', import.meta.url));
  await page.locator('#panel [data-upload]').setInputFiles(jpg);
  await page.getByText('Restore', { exact: true }).waitFor();
  await click('#delivery-open');
  const json = await download('#save-draft');
  const project = JSON.parse(json);
  assert.equal(project.version, 5);
  assert.ok(Object.values(project.state.marks).some(runs => runs[0].bold));
  assert.equal(Object.values(project.state.uploads)[0].data, (await readFile(jpg)).toString('base64'));
  await page.keyboard.press('Escape');
  await click('[data-action="remove"]');
  await click('#delivery-open');
  page.once('dialog', dialog => dialog.accept());
  await page.setInputFiles('#draft-file', { name: '47.workbench.json', mimeType: 'application/json', buffer: json });
  await page.locator('[data-section="9"]').waitFor();
  const { state } = EmailDelivery.restore(EmailPacks[47], project);
  const expected = EmailCore.files(EmailPacks[47], state, EmailPacks.common);
  assert.ok((await download('#zip')).equals(Buffer.from(await EmailZip.create(expected).arrayBuffer())));
  await page.setViewportSize({ width: 360, height: 800 });
  await click('[data-action="tab"][data-value="sections"]');
  await pick(8);
  await click('[data-action="move-up"]');
  await click('[data-action="duplicate"]');
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  await click('#jump');
  assert.ok(await mail.locator('html').evaluate(el => el.scrollWidth <= el.clientWidth));
  await click('[data-canvas=move-up]');
  await click('[data-canvas=move-down]');
  await click('[data-canvas=add]');
  await click('[data-block=paragraph]');
  await click('#jump');
  await page.setViewportSize({ width: 390, height: 800 });
  await click('[data-canvas=save-block]');
  await page.locator('#save-block').waitFor();
  await page.keyboard.press('Escape');
  assert.deepEqual(errors, []);
  console.log('Block insertion, reordering, undo, reload, image replacement, portable drafts and mobile controls passed.');
} finally {
  await browser.close();
}
