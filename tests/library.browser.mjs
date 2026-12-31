// Exercise the real file:// Workbench and IndexedDB in a fresh Chrome profile.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { chromium } from 'playwright-core';

const browser = await chromium.launch({ channel: 'chrome' });
try {
  const page = await browser.newPage({ viewport: { width: 320, height: 690 }, serviceWorkers: 'block' });
  page.setDefaultTimeout(8000);
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  await page.route(/^https?:/, route => {
    errors.push('Unexpected request to ' + route.request().url());
    return route.abort();
  });
  const click = selector => page.locator(selector).click();
  const field = selector => page.locator(selector).inputValue();
  const action = name => click('[data-library-action="' + name + '"]');
  const status = text => page.locator('#library-status').filter({ hasText: text }).waitFor();
  const item = page.locator('#library-list [data-entry]');
  const section = name => page.locator('#outline').getByRole('button', { name, exact: true }).click();
  const insert = (index, key) => `[data-action="insert"][data-index="${index}"][data-value="${key}"]`;
  const link = page.locator('#panel input[placeholder="https://…"]');
  async function protectedLink() {
    const index = await link.getAttribute('data-key');
    assert.equal(await page.locator(`[data-action="insert"][data-index="${index}"]`).count(), 0);
    assert.equal(await link.inputValue(), '');
  }
  async function confirm(name, accept = true) {
    const waiting = page.waitForEvent('dialog');
    const clicked = action(name);
    const dialog = await waiting;
    await (accept ? dialog.accept() : dialog.dismiss());
    await clicked;
    assert.equal(dialog.type(), 'confirm');
  }
  async function saveAs(name, result = 'saved.') {
    await page.fill('#library-name', name);
    await click('#library-save');
    await status(result);
  }

  // Profiles keep public contact details only when explicitly supplied.
  await page.goto(new URL('../index.html#workbench', import.meta.url).href);
  await page.fill('#field-brand', 'Pine & Oak');
  await click('#brands');
  await click('#library-contact summary');
  for (const key of ['website', 'email', 'address']) assert.equal(await field('#library-' + key), '');
  const website = 'https://studio.example/events?a=1&b=2';
  const email = 'help+events@studio.example';
  const address = '22 Birch Street, Bath';
  const name = 'Studio <b>team</b>';
  await page.fill('#library-name', name);
  await page.fill('#library-website', 'javascript:alert(1)');
  await click('#library-save');
  await page.locator('#library-error').filter({ hasText: 'HTTPS' }).waitFor();
  assert.equal(await item.count(), 0);
  await page.fill('#library-website', website);
  await page.fill('#library-email', email);
  await page.fill('#library-address', address);
  await click('#library-save');
  await status('saved.');
  assert.equal(await item.locator('strong').textContent(), name);
  assert.equal(await item.locator('b').count(), 0);
  assert.ok(await page.locator('.library-body').evaluate(el => el.scrollWidth <= el.clientWidth));
  await click('#library-close');
  await page.fill('#hex', '#296640');
  await click('#brands');
  await confirm('update');
  await status('updated.');
  await click('#library-close');

  // Neither the private receipt action nor the unsubscribe URL accepts inserts.
  await page.setViewportSize({ width: 1366, height: 900 });
  await page.selectOption('#pick', '48');
  await page.waitForURL(/#edit\/48$/);
  await click('#brands');
  await action('apply');
  await section('Receipt link');
  await protectedLink();

  // Applying a profile after reload keeps hand-written links until insertion.
  await page.selectOption('#pick', '46');
  await page.waitForURL(/#edit\/46$/);
  await page.reload();
  await section('Board meeting');
  const agenda = await link.getAttribute('data-key');
  await link.fill('https://studio.example/custom');
  await click('[data-action="tab"][data-value="design"]');
  await click('#brands');
  await action('apply');
  assert.equal(await field('#field-brand'), 'Pine & Oak');
  assert.equal(await field('#accent'), '#296640');
  await click('#undo');
  assert.equal(await field('#field-brand'), 'Cedar Court');
  await click('#redo');
  await section('Board meeting');
  assert.equal(await link.inputValue(), 'https://studio.example/custom');
  await click(insert(agenda, 'website'));
  assert.equal(await link.inputValue(), website);
  await click('[data-action="duplicate"]');
  await page.fill('#panel input[value="Board meeting"]', 'Second meeting');
  await click(insert(await link.getAttribute('data-key'), 'email'));
  assert.equal(await link.inputValue(), 'mailto:' + email);
  await section('Newsletter preferences');
  await protectedLink();
  const street = await page.locator('#panel [value*="Grove Lane"]').getAttribute('data-key');
  await click(insert(street, 'address'));
  assert.equal(await field('#field-' + street), address);

  // A named save is independent of the current draft and its tab recovery.
  await click('#projects');
  await saveAs('May issue');
  await page.fill('#library-name', 'may issue');
  await click('#library-save');
  await page.locator('#library-error').filter({ hasText: 'in use' }).waitFor();
  assert.equal(await item.count(), 1);
  await action('rename');
  await saveAs('Community events', 'renamed.');
  await click('#library-close');
  await click('[data-action="tab"][data-value="design"]');
  await page.fill('#field-0', 'Updated issue');
  await click('#projects');
  await confirm('update');
  await status('updated.');
  await click('#library-close');
  page.once('dialog', dialog => dialog.accept());
  await click('[data-action="reset"]');
  assert.notEqual(await field('#field-0'), 'Updated issue');
  await page.selectOption('#pick', 'account');
  await page.waitForURL(/#workbench$/);
  await page.reload();
  await click('#projects');
  await item.filter({ hasText: 'Community events' }).waitFor();
  assert.equal(await page.locator('[data-library-action="update"]').count(), 0);
  await confirm('open', false);
  assert.equal(await field('#pick'), 'account');
  await confirm('open');
  await page.waitForURL(/#edit\/46$/);
  assert.equal(await field('#field-0'), 'Updated issue');
  await click('#delivery-open');
  const download = page.waitForEvent('download');
  await click('#save-draft');
  const file = await download;
  const draft = JSON.parse(await readFile(await file.path(), 'utf8'));
  await file.delete();
  assert.equal(draft.version, 2);
  assert.equal(draft.state.copies.length, 1);
  for (const value of ['Second meeting', website, 'mailto:' + email, address]) {
    assert.ok(Object.values(draft.state.values).includes(value), value);
  }
  await click('#dismiss');
  for (const button of ['#projects', '#brands']) {
    await click(button);
    await confirm('delete', false);
    assert.equal(await item.count(), 1);
    await confirm('delete');
    await status('deleted.');
    assert.equal(await item.count(), 0);
    await click('#library-close');
  }

  // Denied storage must leave the current draft editable.
  await page.evaluate(() => Object.defineProperty(window, 'indexedDB', {
    get() { throw new DOMException('Denied', 'SecurityError'); },
  }));
  await click('#projects');
  await page.locator('#library-error').filter({ hasText: 'unavailable' }).waitFor();
  await page.keyboard.press('Escape');
  assert.equal(await field('#field-0'), 'Updated issue');
  assert.deepEqual(errors, []);
  console.log('Offline projects, duplicate sections, brand contacts and storage recovery passed.');
} finally {
  await browser.close();
}
