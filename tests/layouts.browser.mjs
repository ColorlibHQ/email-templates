// Browser-only workflow. No provider, send or other external requests.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { chromium } from 'playwright-core';

const url = new URL(process.env.GALLERY_URL || new URL('../index.html', import.meta.url));
const browser = await chromium.launch({ channel: 'chrome' });
try {
  const page = await browser.newPage({ viewport: { width: 1440, height: 980 }, serviceWorkers: 'block' });
  page.setDefaultTimeout(16000);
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
  const pair = mail.locator('[data-section="1"]');
  const title = 'Open studio & exhibition';
  const columns = pair.locator('.mj-outlook-group-fix');
  const ready = async () => {
    await pair.getByText(title, { exact: true }).waitFor();
    await page.locator('#save-state').filter({ hasText: 'Saved locally' }).waitFor();
  };
  const draft = async () => {
    await click('#delivery-open');
    const waiting = page.waitForEvent('download');
    await click('#save-draft');
    const file = await waiting;
    const project = JSON.parse(await readFile(await file.path(), 'utf8'));
    await file.delete();
    await page.keyboard.press('Escape');
    return project;
  };
  const add = async type => {
    await click('[data-action=add]');
    await click('[data-block=' + type + ']');
  };
  async function openStyle() {
    if (!await page.locator('.block-style[open]').count()) await click('.block-style summary');
  }
  await page.goto(url.href + '#studio');
  await click('#home-blank');
  await page.fill('#field-0', 'Studio news');
  await add('columns');
  await pair.getByText('At the studio', { exact: true }).fill(title);
  await click('[data-style=ratio][value="60"]');
  await page.fill('[data-style=gap]', '16');
  await page.selectOption('[data-style=right]', 'text');
  await pair.locator('.mj-column-per-60').waitFor();
  await ready();
  assert.equal(await pair.locator('img').count(), 1);
  // Read both boxes in the parent page in one pass. The preview document
  // can be replaced between a width change and a second frame evaluation.
  async function geometry(mobile) {
    const result = await page.waitForFunction(phone => {
      const doc = document.querySelector('#mail')?.contentDocument;
      const nodes = doc?.querySelectorAll('[data-section="1"] .mj-outlook-group-fix');
      if (nodes?.length !== 2) return false;
      const boxes = Array.from(nodes, node => {
        const { x, y, width } = node.getBoundingClientRect();
        return { x, y, width };
      });
      if (boxes.some(box => !box.width) || (boxes[1].y > boxes[0].y) !== phone) return false;
      return boxes;
    }, mobile);
    return result.jsonValue();
  }
  const [a, b] = await geometry(false);
  assert.ok(a.x < b.x && Math.abs(a.y - b.y) < 1 && Math.abs(a.width / b.width - 1.5) < 0.01);
  await openStyle();
  await page.fill('[data-hex=background]', '#eef4e2');
  await page.fill('[data-hex=headingColor]', '#14341a');
  await page.fill('[data-style=headingSize]', '27');
  await page.selectOption('[data-style=font]', 'serif');
  await click('[data-style=align][value=center]');
  await page.fill('[data-style=radius]', '13');
  await page.fill('[data-style=top]', '30');
  await page.fill('[data-style=inset]', '15');
  await page.fill('[data-style=gap]', '500');
  await page.locator('[data-style=gap]:invalid').waitFor();
  await page.locator('[data-style=gap]').blur();
  assert.equal(await page.inputValue('[data-style=gap]'), '16');
  await page.waitForFunction(() => {
    const node = document.querySelector('#mail')?.contentDocument?.querySelector('h3');
    if (!node) return false;
    const css = node.ownerDocument.defaultView.getComputedStyle(node);
    return css.fontSize === '27px' && css.fontFamily.includes('Georgia') && css.textAlign === 'center'
      && css.color === 'rgb(20, 52, 26)';
  });
  await click('[data-action=width][data-value=mobile]');
  const [mobileA, mobileB] = await geometry(true);
  assert.ok(mobileA.x === mobileB.x && mobileA.width === mobileB.width && mobileA.y < mobileB.y);
  await click('[data-action=width][data-value=desktop]');
  await click('[data-style=swap]');
  await columns.last().getByText(title, { exact: true }).waitFor();
  await click('#undo');
  await columns.first().getByText(title, { exact: true }).waitFor();
  await click('#redo');
  await columns.last().getByText(title, { exact: true }).waitFor();
  await click('[data-action=save-block]');
  await page.fill('#block-name', 'Studio pair');
  await click('#save-block .primary');
  await page.locator('#save-block').waitFor({ state: 'detached' });
  const saved = await draft();
  assert.equal(saved.version, 4);
  assert.equal(saved.state.styles[1].reversed, true);
  assert.equal(saved.state.styles[1].gap, 16);
  await page.reload();
  await ready();
  await columns.last().getByText(title, { exact: true }).waitFor();
  await click('#outline [data-section="1"] [data-action=section]');
  await openStyle();
  assert.equal(await page.inputValue('[data-style=radius]'), '13');
  await click('[data-style=reset]');
  assert.equal(await page.inputValue('[data-style=radius]'), '8');
  assert.equal(await page.inputValue('[data-style=left]'), 'text');
  await columns.last().getByText(title, { exact: true }).waitFor();
  await page.selectOption('#pick', '47');
  await page.locator('.design-palette').waitFor();
  await click('.design-palette summary');
  const original = await page.locator('[data-palette]').first().getAttribute('data-palette');
  await page.fill('[data-palette-hex]', '#d3efde');
  await page.waitForFunction(() => document.querySelector('#mail')?.contentDocument?.body?.style.backgroundColor === 'rgb(211, 239, 222)');
  assert.equal((await draft()).state.palette[original], '#d3efde');
  // An original palette edit can be the only change in a fresh draft.
  await page.evaluate(() => EmailRecovery.flush());
  assert.equal(await page.textContent('#save-state'), 'Saved locally');
  await page.reload();
  await page.locator('.design-palette summary').click();
  assert.equal(await page.inputValue('[data-palette-hex]'), '#d3efde');
  await page.waitForFunction(() => document.querySelector('#mail')?.contentDocument?.body?.style.backgroundColor === 'rgb(211, 239, 222)');
  await click('[data-palette-reset-all]');
  assert.equal((await draft()).version, 1);
  await click('#undo');
  await click('[data-action=add]');
  await click('[aria-controls=saved-blocks]');
  await click('[data-reuse]');
  await mail.getByText(title, { exact: true }).waitFor();
  await click('[data-action=format][data-value=mjml]');
  const source = await page.textContent('#code');
  assert.ok(source.includes('#d3efde') && source.includes('#eef4e2') && source.includes('width="60%"'));
  assert.ok(source.indexOf('Meet the team') < source.indexOf('Open studio &amp; exhibition'));
  await click('#bench-link');
  await click('#home-blank');
  await page.locator('#canvas-start').waitFor();
  await page.setViewportSize({ width: 320, height: 740 });
  for (const type of ['hero', 'quote', 'callout', 'links', 'spacer', 'columns']) {
    await add(type);
    await openStyle();
    assert.ok(await page.locator('#panel').evaluate(el => el.scrollWidth <= el.clientWidth), 'Panel overflow in ' + type);
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  }
  await click('#jump');
  await mail.getByText('Meet the team').waitFor();
  assert.ok(await mail.locator('body').evaluate(body => body.scrollWidth <= body.clientWidth));
  assert.deepEqual(errors, []);
  console.log('Responsive columns, content swapping, styles, palette, saved blocks and mobile layouts passed.');
} finally {
  await browser.close();
}
