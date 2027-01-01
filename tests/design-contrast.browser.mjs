// Read the actual browser's computed email colors, offline or on GitHub Pages.
import assert from 'node:assert/strict';
import { chromium } from 'playwright-core';

const url = new URL(process.env.GALLERY_URL || new URL('../index.html', import.meta.url));
const browser = await chromium.launch({ channel: 'chrome' });
try {
  const page = await browser.newPage({ serviceWorkers: 'block' });
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  await page.context().route(/^https?:/, route => {
    const req = route.request();
    if (req.method() === 'GET' && req.url().startsWith(new URL('./', url).href)) return route.continue();
    errors.push('Unexpected request to ' + req.url());
    return route.abort();
  });
  await page.goto(url.href);
  const result = await page.evaluate(async () => {
    const frame = document.createElement('iframe');
    frame.sandbox = 'allow-same-origin';
    frame.width = '680';
    document.body.append(frame);
    async function preview(pack, state, html) {
      const layout = EmailCore.expand(pack, state);
      html ??= EmailCore.render(EmailInline.annotate(layout, false), state, true).html;
      const loaded = new Promise(resolve => { frame.onload = resolve; });
      frame.srcdoc = EmailUI.preview(html, pack, state.uploads);
      await loaded;
      const doc = frame.contentDocument;
      EmailInline.bind(doc, { select() {}, edit() {}, end() {} });
      return doc;
    }
    const { inspect } = EmailDesignContrast;
    const pack = await EmailUI.load(47);
    const base = EmailCore.draft(pack);
    const original = inspect(await preview(pack, base), pack, base);
    const painted = EmailStyles.paint(pack, base, '#fffdf3', '#183d30');
    const copied = EmailCore.duplicate(pack, painted, 1);
    const added = EmailCore.insert(pack, copied, 'paragraph');
    const state = EmailStyles.update(pack, added, pack.sections.length + 1, { color: '#ffffff' });
    const doc = await preview(pack, state);
    const before = doc.documentElement.outerHTML;
    const pairs = inspect(doc, pack, state);
    const unchanged = doc.documentElement.outerHTML === before;
    doc.querySelector('[data-field="5"]').focus();
    const focused = inspect(doc, pack, state);
    const account = inspect(doc, await EmailUI.load('account'), state);
    const hidden = { ...state, hidden: [1] };
    const visible = inspect(await preview(pack, hidden), pack, hidden);
    const photo = await EmailUI.load(1);
    const draft = EmailCore.draft(photo);
    const hero = inspect(await preview(photo, draft), photo, draft).filter(pair => pair.section === 1);

    // Same foreground but different font sizes, a hidden row and an
    // uncertain overlay. Use actual "Market figures" field indices.
    const sample = '<html><head></head><body style="background:white"><div data-section="3">' +
      ['font-size:16px', 'font-size:18px', 'font-size:19px;font-weight:700', 'font-size:24px',
        'display:none', 'opacity:0', 'background:linear-gradient(white,black)'].map((style, i) =>
        '<div style="color:#777777;' + style + '"><span data-inline data-field="' + (8 + i) + '">Test</span></div>'
      ).join('') + '</div></body></html>';
    const grouped = inspect(await preview(pack, base, sample), pack, base);
    return { original, pairs, unchanged, focused, account, visible, hero, grouped, copy: pack.sections.length };
  });
  const { original, pairs, unchanged, focused, account, visible, hero, grouped, copy } = result;
  assert.ok(unchanged);
  assert.deepEqual(focused, pairs);
  assert.deepEqual(account, []);
  assert.ok(!original.some(pair => pair.field === 5));
  assert.deepEqual(pairs.filter(pair => pair.color === '#183d30').map(pair => pair.section), [1, copy]);
  assert.ok(pairs.every(pair => pair.section <= copy), 'Shared blocks have their own checks');
  const title = pairs.find(pair => pair.field === 5);
  assert.equal(title.palette, '#fffdf3');
  assert.equal(title.min, 3);
  assert.equal(title.background, '#183d30');
  assert.equal(title.ratio, 1);
  assert.deepEqual(visible, pairs.filter(pair => pair.section !== 1));
  assert.equal(hero.filter(pair => pair.ratio === null).length, 1);
  assert.ok(hero.some(pair => pair.field === 8 && pair.ratio < 4.5 && pair.background === '#f3a333'));
  assert.deepEqual(grouped.map(pair => pair.field), [8, 14]);
  assert.equal(grouped[0].min, 4.5);
  assert.ok(grouped[0].ratio > 4.47 && grouped[0].ratio < 4.5);
  assert.equal(grouped[1].ratio, null);
  assert.deepEqual(errors, []);
  console.log('Original template colors, duplicate sections, overlay review and contrast thresholds passed.');
} finally {
  await browser.close();
}
