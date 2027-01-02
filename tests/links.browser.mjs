// Exercise a local or deployed gallery. Never follow, fetch or send link destinations.
import assert from 'node:assert/strict';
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
  const link = i => page.locator('[data-link-url="' + i + '"]');
  async function checkWidth() {
    const overflow = await page.locator('html,#link-manager,#lm-scroll,#lm-tools,#lm-review').evaluateAll(elements =>
      elements.filter(e => e.clientWidth && e.scrollWidth > e.clientWidth + 1).map(e => e.id || e.tagName));
    assert.deepEqual(overflow, []);
  }
  await page.goto(url.href + '#edit/47');
  await click('[data-action=tab][data-value=checks]');
  await click('#manage-links');
  assert.equal(await page.locator('[data-link-url]').count(), 2);
  assert.match(await page.textContent('.lm-lock'), /Subscription/);
  assert.equal(await link(26).count(), 0);
  assert.ok(await page.isDisabled('#lm-next'));
  await checkWidth();

  // Validate individual URLs and explicitly save one public destination for reuse.
  await link(17).fill('javascript:alert(1)');
  assert.equal(await link(17).getAttribute('aria-invalid'), 'true');
  assert.ok(await page.isDisabled('#lm-next'));
  const base = 'https://links.example.org/';
  await link(17).fill(base + 'report');
  await click('#lm-empty');
  assert.equal(await page.textContent('#lm-selected'), '1 selected');
  await page.fill('#lm-url', base + 'private?token=abcdef');
  await click('#lm-bookmarks summary');
  await page.fill('#lm-name', 'Directions');
  await click('#lm-store');
  assert.match(await page.textContent('#lm-storage'), /public HTTPS URL/);
  await page.fill('#lm-url', base + 'house?ref=map#visit');
  await click('#lm-store');
  await page.getByText('Destination saved locally.').waitFor();
  await click('#lm-stage');
  assert.equal(await link(22).inputValue(), base + 'house?ref=map#visit');
  await click('#lm-next');
  assert.equal(await page.locator('.lm-change').count(), 2);
  await click('#lm-cancel');
  assert.equal(await link(17).inputValue(), base + 'report');

  // Stage a multi-operation batch, then apply, undo and redo as a single transaction.
  await click('#lm-all');
  assert.equal(await page.textContent('#lm-selected'), '2 selected');
  await page.selectOption('#lm-action', 'replace');
  await page.fill('#lm-find', 'links.example.org');
  await page.fill('#lm-with', 'news.example.org');
  await click('#lm-stage');
  await page.selectOption('#lm-action', 'utm');
  await page.fill('#lm-medium', 'email');
  await page.fill('#lm-campaign', 'Open house');
  await click('#lm-stage');
  const after = 'https://news.example.org/house?ref=map&utm_medium=email&utm_campaign=Open+house#visit';
  assert.equal(await link(22).inputValue(), after);
  await click('#lm-next');
  assert.ok((await page.textContent('#lm-review')).includes(after));
  await click('#lm-next');
  await click('#undo');
  await click('#links-open');
  assert.equal(await link(17).inputValue(), '');
  assert.equal(await link(22).inputValue(), '');
  await page.keyboard.press('Escape');
  await click('#redo');
  await page.reload();
  await click('#links-open');
  assert.equal(await link(17).inputValue(), 'https://news.example.org/report?utm_medium=email&utm_campaign=Open+house');
  assert.equal(await link(22).inputValue(), after);

  // The destination is still local after a reload and is independent of draft history.
  for (const width of [980, 761, 760, 390, 320]) {
    await page.setViewportSize({ width, height: 710 });
    await checkWidth();
  }
  await click('#lm-all');
  await click('#lm-switch');
  await page.selectOption('#lm-library', { label: 'Directions' });
  await checkWidth();
  await click('#lm-stage');
  assert.equal(await link(17).inputValue(), base + 'house?ref=map#visit');
  await click('#lm-next');
  await checkWidth();
  await page.keyboard.press('Escape');
  await click('#links-open');
  assert.equal(await link(22).inputValue(), after);
  await click('#lm-close');
  await page.setViewportSize({ width: 1400, height: 900 });
  await page.selectOption('#pick', '41');
  await page.waitForURL(/#edit\/41$/);
  await click('#links-open');
  assert.equal(await link(8).count(), 0);
  assert.match(await page.textContent('.lm-lock'), /Private action/);
  assert.equal(await page.isVisible('#lm-library'), false);
  await click('[data-link-locate="8"]');
  assert.equal(await page.evaluate(() => document.activeElement.id), 'field-8');

  // A link made on the canvas is edited alongside button URLs in the same batch.
  const text = page.frameLocator('#mail').locator('[contenteditable][data-field="5"]');
  await text.evaluate(el => {
    el.scrollIntoView({ block: 'center' });
    el.focus();
    el.ownerDocument.getSelection().setBaseAndExtent(el.firstChild, 0, el.firstChild, 6);
  });
  await page.keyboard.press('Control+k');
  await page.fill('#inline-url', base + 'design');
  await page.press('#inline-url', 'Enter');
  await text.locator('a').waitFor();
  await click('#links-open');
  assert.equal(await link('5:0').inputValue(), base + 'design');
  await click('#lm-all');
  await page.fill('#lm-url', base + 'new');
  await click('#lm-stage');
  await click('#lm-next');
  assert.equal(await page.locator('.lm-change').count(), 2);
  await click('#lm-next');
  await click('[data-action=format][data-value=html]');
  assert.equal((await page.textContent('#code')).split(base + 'new').length, 3);

  await page.selectOption('#pick', '5');
  await page.waitForURL(/#edit\/5$/);
  await click('#links-open');
  await click('[data-link-group="0"]');
  assert.equal(await page.textContent('#lm-selected'), '6 selected');
  await page.fill('#lm-url', base + 'home');
  await click('#lm-stage');
  assert.equal(await page.textContent('#lm-count'), '6 changes pending');
  await click('[data-link-group="0"]');
  assert.equal(await page.textContent('#lm-selected'), '0 selected');
  await click('#lm-cancel');
  assert.deepEqual(errors, []);
  console.log('Link review, protected actions, local destinations, mobile controls and undo passed.');
} finally {
  await browser.close();
}
