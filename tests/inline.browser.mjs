// Real canvas selections and keyboard commands, offline or on GitHub Pages.
import assert from 'node:assert/strict';
import { chromium } from 'playwright-core';

const url = new URL(process.env.GALLERY_URL || new URL('../index.html', import.meta.url));
const browser = await chromium.launch({ channel: 'chrome' });
try {
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, serviceWorkers: 'block' });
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
  const field = index => mail.locator('[contenteditable][data-field="' + index + '"]');
  const copy = field(11);
  const bar = page.locator('#inline-toolbar');
  const action = name => bar.locator('[data-inline-action="' + name + '"]');
  const destination = bar.locator('#inline-url');
  const link = 'https://school.example/garden?class=6&year=2027';
  const press = key => page.keyboard.press(key);
  async function select(index, phrase, backwards = false) {
    await field(index).waitFor();
    // Work from the parent, just as Workbench does with a sandboxed preview.
    await page.evaluate(({ index, phrase, backwards }) => {
      const doc = document.querySelector('#mail').contentDocument;
      const el = doc.querySelector('[data-field="' + index + '"]');
      el.scrollIntoView({ block: 'center' });
      el.focus();
      const start = el.textContent.indexOf(phrase);
      if (start < 0) throw new Error('Missing text ' + phrase);
      const point = offset => {
        const walker = doc.createTreeWalker(el, NodeFilter.SHOW_TEXT);
        while (walker.nextNode()) {
          const text = walker.currentNode;
          if (offset <= text.length) return [text, offset];
          offset -= text.length;
        }
        throw new Error('Cannot locate selection');
      };
      const a = point(start), b = point(start + phrase.length);
      const range = doc.getSelection();
      if (backwards) range.setBaseAndExtent(...b, ...a);
      else range.setBaseAndExtent(...a, ...b);
    }, { index, phrase, backwards });
  }
  async function fits() {
    await bar.waitFor();
    assert.ok(await bar.evaluate(node => {
      const box = node.getBoundingClientRect();
      return box.left >= 0 && box.right <= innerWidth && box.top >= 0 && box.bottom <= innerHeight;
    }));
  }

  await page.goto(url.href + '#edit/42');
  await select(11, 'by 3 pm', true);
  await fits();
  await action('bold').click();
  assert.equal(await copy.locator('strong').textContent(), 'by 3 pm');
  assert.equal(await action('bold').getAttribute('aria-pressed'), 'true');
  await press('Control+i');
  assert.equal(await copy.locator('em').textContent(), 'by 3 pm');
  await action('clear').click();
  assert.equal(await copy.locator('strong,em').count(), 0);
  await press('Control+b');
  assert.equal(await copy.locator('strong').textContent(), 'by 3 pm');
  await select(11, 'garden visit');
  await press('Control+k');
  await destination.fill('javascript:alert(1)');
  await press('Enter');
  await bar.locator('[role=alert]').waitFor();
  assert.equal(await copy.locator('a').count(), 0);
  const first = 'https://school.example/garden';
  await destination.fill(first);
  await press('Enter');
  assert.equal(await copy.locator('a').textContent(), 'garden visit');
  assert.equal(await copy.locator('a[href]').count(), 0);
  await copy.locator('a').click();
  await fits();
  assert.equal(await action('href').textContent(), 'Edit link');
  await press('Control+k');
  assert.equal(await destination.inputValue(), first);
  await destination.fill(link);
  await bar.locator('button[type=submit]').click();
  await select(11, 'visit');
  await fits();
  await action('href').click();
  assert.equal(await destination.inputValue(), link);
  await action('unlink').click();
  assert.equal(await copy.locator('a').count(), 0);
  await press('Control+z');
  await copy.locator('a').waitFor();
  await page.locator('#save-state').filter({ hasText: 'Saved locally' }).waitFor();
  await page.reload();
  await copy.locator('a').waitFor();
  assert.equal(await copy.locator('strong').textContent(), 'by 3 pm');

  // UTF-16 offsets stay aligned across line breaks, inspector and canvas edits.
  await copy.click();
  const prefix = '🌱 <field> & ';
  await page.fill('#field-11', prefix + await copy.textContent());
  await copy.filter({ hasText: prefix.trim() }).waitFor();
  assert.equal(await copy.locator('a').textContent(), 'garden visit');
  await select(11, 'visit');
  await page.keyboard.insertText('walk');
  assert.equal(await copy.locator('a').textContent(), 'garden walk');
  assert.equal(await copy.locator('strong').textContent(), 'by 3 pm');
  await select(11, 'Please');
  await press('ArrowRight');
  await press('Shift+Enter');
  await page.keyboard.type('Then');
  await page.keyboard.insertText(' <img src=x>');
  assert.equal(await copy.locator('img').count(), 0);
  assert.ok((await page.inputValue('#field-11')).includes('Please\nThen <img src=x> sign'));
  await select(11, 'Then');
  await press('ArrowLeft');
  for (let i = 0; i < 4; i++) await press('Shift+ArrowRight');
  await fits();
  await press('Tab');
  assert.ok(await action('bold').evaluate(el => el === document.activeElement));
  await press('ArrowRight');
  await press('Enter');
  assert.equal(await copy.locator('em').textContent(), 'Then');
  await press('Control+\\');
  assert.equal(await copy.locator('em').count(), 0);
  await press('Escape');
  await bar.waitFor({ state: 'hidden' });
  await select(11, 'garden walk');
  await press('Alt+F10');
  assert.ok(await action('bold').evaluate(el => el === document.activeElement));
  await press('ArrowRight');
  await press('Enter');
  assert.equal(await copy.locator('em').textContent(), 'garden walk');
  await click('[data-action=format][data-value=html]');
  assert.ok(await bar.isHidden());
  const html = await page.textContent('#code');
  assert.ok(html.includes('🌱 &lt;field&gt; &amp; '));
  assert.ok(html.includes('Please<br/>Then &lt;img src=x&gt;'));
  assert.ok(html.includes(link.replace('&', '&amp;')));
  assert.doesNotMatch(html, /data-inline|data-field|contenteditable|inline-toolbar/);
  await click('[data-action=format][data-value=text]');
  assert.ok((await page.textContent('#code')).includes('garden walk (' + link + ')'));
  await click('[data-action=format][data-value=preview]');
  await select(13, 'Open');
  assert.ok(await bar.isHidden());

  await page.setViewportSize({ width: 320, height: 680 });
  await click('#jump');
  await select(11, 'garden walk');
  await fits();
  await action('href').click();
  await destination.waitFor();
  await fits();
  await press('Escape');
  assert.ok(await destination.isHidden());
  assert.equal(await copy.locator('a').textContent(), 'garden walk');
  assert.deepEqual(errors, []);
  console.log('Floating text controls, keyboard formatting, inline links, history, mobile and export passed.');
} finally {
  await browser.close();
}
