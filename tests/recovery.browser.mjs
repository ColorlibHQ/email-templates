// Real browser storage on file://, with no companion, provider or external requests.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { chromium } from 'playwright-core';

const browser = await chromium.launch({ channel: 'chrome' });
try {
  const context = await browser.newContext({ viewport: { width: 1350, height: 800 }, serviceWorkers: 'block' });
  context.setDefaultTimeout(8000);
  const errors = [];
  context.on('page', tab => tab.on('pageerror', e => errors.push(e.message)));
  await context.route(/^https?:/, route => {
    errors.push('Unexpected request to ' + route.request().url());
    return route.abort();
  });
  const page = await context.newPage();
  const url = new URL('../index.html#edit/47', import.meta.url).href;
  const rows = tab => tab.evaluate(async () => {
    await EmailRecovery.flush();
    return EmailRecovery.list();
  });
  const subject = tab => tab.locator('#field-0');
  await page.goto(url);
  await subject(page).waitFor();
  // Open an actual version-one database before the first autosave. Updating
  // legacy content should share one image across projects, blocks and drafts.
  const migration = await page.evaluate(async () => {
    function request(op) {
      return new Promise((resolve, reject) => {
        op.onsuccess = () => resolve(op.result);
        op.onerror = () => reject(op.error);
      });
    }
    const name = 'colorlib-email-workbench';
    const legacy = indexedDB.open(name, 1);
    const pack = EmailPacks[47];
    const state = EmailCore.draft(pack);
    const index = pack.fields.findIndex(f => f.type === 'image' && f.section === 2);
    const data = EmailPacks.blank.assets['images/workbench-photo.jpg'];
    state.uploads[index] = { path: 'images/custom-' + index + '.jpg', type: 'image/jpeg', data };
    const project = EmailDelivery.project(pack, state);
    const row = { id: 1, mode: 'projects', key: 'story', name: 'Story', template: '47', revision: 1 };
    legacy.onupgradeneeded = () => {
      const entries = legacy.result.createObjectStore('entries', { keyPath: 'id', autoIncrement: true });
      entries.createIndex('mode', 'mode');
      entries.createIndex('name', ['mode', 'key'], { unique: true });
      entries.put(row);
      legacy.result.createObjectStore('drafts').put(project, row.id);
    };
    (await request(legacy)).close();
    const { read, store } = EmailLibrary;
    const original = await read(row);
    const [updated] = await store('projects', 'update', row, { ...row, revision: 2 }, original);
    const [block] = await store('blocks', 'save', null, { mode: 'blocks', revision: 1 }, EmailBlocks.capture(pack, state, 2));
    const [auto] = await store('recovery', 'add', null, { mode: 'recovery', revision: 1 }, project);
    const db = await request(indexedDB.open(name));
    const images = () => request(db.transaction('images').objectStore('images').count());
    const counts = [await images()];
    await store('recovery', 'delete', auto);
    await store('projects', 'delete', updated);
    counts.push(await images());
    const remaining = await store('blocks', 'open', block);
    await store('blocks', 'delete', block);
    counts.push(await images());
    db.close();
    return { counts, migrated: original.state.uploads[index].data === data,
      restored: remaining.fields.some(f => f.upload?.data === data) };
  });
  assert.deepEqual(migration, { counts: [1, 1, 0], migrated: true, restored: true });
  assert.deepEqual(await rows(page), []);
  await page.selectOption('#pick', 'account');
  await page.waitForSelector('#headings');
  assert.deepEqual(await rows(page), []);
  await page.fill('#field-brand', 'Cove Studio');
  assert.equal((await rows(page))[0].template, 'account');
  await page.reload();
  assert.equal(await page.inputValue('#field-brand'), 'Cove Studio');

  // Starting another blank email must preserve the first autosave.
  await page.selectOption('#pick', 'blank');
  await subject(page).waitFor();
  assert.equal((await rows(page)).length, 1);
  await subject(page).fill('My first blank email');
  const blank = (await rows(page)).find(r => r.template === 'blank');
  assert.equal(await page.evaluate(async r => (await EmailRecovery.read(r)).version, blank), 3);
  await page.reload();
  assert.equal(await subject(page).inputValue(), 'My first blank email');
  await page.evaluate(() => EmailWorkbench.startBlank());
  assert.notEqual(await subject(page).inputValue(), 'My first blank email');
  assert.equal((await rows(page)).length, 2);
  await subject(page).fill('My second blank email');
  assert.equal((await rows(page)).filter(r => r.template === 'blank').length, 2);
  assert.equal(await page.evaluate(async r => (await EmailRecovery.read(r)).state.values[0], blank), 'My first blank email');

  // Recover a pre-autosave tab snapshot, then reload before the debounce ends.
  await page.selectOption('#pick', '47');
  await page.waitForFunction(() => EmailPacks[47] && document.getElementById('field-brand')?.value === EmailPacks[47].brand);
  await page.evaluate(() => {
    const pack = EmailPacks[47];
    const state = { ...EmailCore.draft(pack), values: { 0: 'Original subject' } };
    const { layout } = EmailDelivery.project(pack, state);
    sessionStorage.setItem('colorlib-email-v1-47', JSON.stringify({ signature: layout, state, message: 0 }));
  });
  await page.reload();
  assert.equal(await subject(page).inputValue(), 'Original subject');
  await rows(page);
  await subject(page).fill('Before immediate reload');
  await page.reload();
  assert.equal(await subject(page).inputValue(), 'Before immediate reload');
  const first = (await rows(page)).filter(r => r.template === '47');
  assert.equal(first.length, 1);

  // Simulate an opener-cloned tab. Both tabs initially refer to the same
  // revision, but editing an obsolete copy must fork instead of clobbering.
  const second = await context.newPage();
  await second.goto(url);
  assert.notEqual(await subject(second).inputValue(), 'Before immediate reload');
  const snapshot = await page.evaluate(() => sessionStorage.getItem('colorlib-email-v1-47'));
  await second.evaluate(data => sessionStorage.setItem('colorlib-email-v1-47', data), snapshot);
  await second.reload();
  assert.equal(await subject(second).inputValue(), 'Before immediate reload');
  await subject(page).fill('First tab');
  await rows(page);
  await subject(second).fill('Second tab');
  const concurrent = (await rows(second)).filter(r => r.template === '47');
  assert.deepEqual(concurrent.map(r => r.name).sort(), ['First tab', 'Second tab']);
  await assert.rejects(second.evaluate(row => EmailRecovery.remove(row), first[0]));
  assert.deepEqual(await page.evaluate(() => EmailLibrary.list()), []);

  // Merely opening an autosave through Home does not advance its revision.
  const saved = concurrent.find(r => r.name === 'Second tab');
  await second.goto(new URL('../index.html#studio', import.meta.url).href);
  await second.locator('#home-recent [data-home-open][title="Second tab"]').click();
  assert.equal(await subject(second).inputValue(), saved.name);
  await second.reload();
  assert.equal(await subject(second).inputValue(), saved.name);
  assert.deepEqual((await rows(second)).find(r => r.id === saved.id), saved);
  // Pending tab edits survive a failed write and a concurrent deletion.
  await second.evaluate(() => Object.defineProperty(window, 'indexedDB', {
    get() { throw new DOMException('Full', 'QuotaExceededError'); },
  }));
  await subject(second).fill('Unsaved version');
  await second.evaluate(() => EmailRecovery.flush());
  await second.locator('#recovery-warning').waitFor();
  await page.evaluate(row => EmailRecovery.remove(row), saved);
  await second.reload();
  assert.equal(await subject(second).inputValue(), 'Unsaved version');
  const fork = (await rows(second)).find(r => r.name === 'Unsaved version');
  assert.notEqual(fork.id, saved.id);
  // A clean tab, by contrast, must not resurrect an explicitly deleted row.
  await page.evaluate(row => EmailRecovery.remove(row), fork);
  await second.reload();
  assert.notEqual(await subject(second).inputValue(), 'Unsaved version');
  assert.ok(!(await rows(second)).some(r => r.name === 'Unsaved version'));
  await second.close();

  // A near-limit JPEG expands beyond the usual 5 MiB sessionStorage quota.
  const photo = await readFile(new URL('../screenshots/47.jpg', import.meta.url));
  const image = Buffer.alloc(4 * 1024 * 1024 - 1);
  photo.copy(image);
  await page.click('#outline [data-section="2"] [data-action="section"]');
  await page.locator('#panel [data-upload]').setInputFiles({ name: 'large.jpg', mimeType: 'image/jpeg', buffer: image });
  await page.locator('[data-action="original"]').waitFor();
  const current = (await rows(page)).find(r => r.name === 'First tab');
  assert.ok(JSON.stringify(current).length < 1024);
  assert.equal(await page.evaluate(async row => {
    const project = await EmailRecovery.read(row);
    return atob(Object.values(project.state.uploads)[0].data).length;
  }, current), image.length);
  assert.ok(await page.evaluate(() => sessionStorage.getItem('colorlib-email-v1-47').length < 4096));
  await page.reload();
  assert.equal(await subject(page).inputValue(), 'First tab');
  await page.click('#outline [data-section="2"] [data-action="section"]');
  await page.locator('[data-action="original"]').waitFor();

  // Denied writes leave the previous version intact, with a working backup
  // on the narrowest layout even if tab storage also becomes unavailable.
  await page.setViewportSize({ width: 320, height: 700 });
  await page.click('[data-action="tab"][data-value="design"]');
  await page.evaluate(() => {
    // Fail the second write, after the new subject has entered the index.
    // The transaction must roll back both the index and its large image data.
    const put = IDBObjectStore.prototype.put;
    IDBObjectStore.prototype.put = function (...args) {
      if (this.name !== 'drafts') return put.apply(this, args);
      Object.defineProperty(this.transaction, 'error', { value: new DOMException('Full', 'QuotaExceededError') });
      this.transaction.abort();
    };
    Object.defineProperty(window, 'sessionStorage', { get() { throw new DOMException('Denied', 'SecurityError'); } });
  });
  await subject(page).fill('Keep this edit');
  const previous = (await rows(page)).find(r => r.id === current.id);
  assert.equal(previous.name, 'First tab');
  assert.equal(previous.revision, current.revision);
  assert.equal(await page.evaluate(async row => (await EmailRecovery.read(row)).state.values[0], previous), 'First tab');
  await page.locator('#save-state').filter({ hasText: 'Not saved' }).waitFor();
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  const downloading = page.waitForEvent('download');
  await page.click('#recovery-warning button');
  const file = await downloading;
  assert.equal(file.suggestedFilename(), '47.workbench.json');
  const backup = JSON.parse(await readFile(await file.path(), 'utf8'));
  await file.delete();
  assert.equal(backup.state.values[0], 'Keep this edit');
  assert.ok(image.equals(Buffer.from(Object.values(backup.state.uploads)[0].data, 'base64')));
  await page.reload();
  assert.equal(await subject(page).inputValue(), 'First tab');
  assert.deepEqual((await rows(page)).find(r => r.id === current.id), current);
  assert.deepEqual(errors, []);
  console.log('Offline recovery, legacy tabs, stale edits, large uploads and backup downloads passed.');
} finally {
  await browser.close();
}
