import test from 'node:test';
import assert from 'node:assert/strict';
import '../gallery/catalog.js';
import '../gallery/core.js';
import '../gallery/styles.js';
import '../gallery/contrast.js';
import '../gallery/delivery.js';
import '../gallery/packs/blank.js';
import '../gallery/packs/1.js';

const { ratio, pairs, defaults } = EmailContrast;
const { draft, insert, render } = EmailCore;
const { blank } = EmailPacks;
const read = (type, style) => pairs(type, style, draft(blank), blank);

test('Contrast compares linear sRGB at full precision, including near misses', () => {
  assert.equal(ratio('#000000', '#FFFFFF'), 21);
  assert.equal(ratio('#AaCc55', '#aacc55'), 1);
  assert.ok(Math.abs(ratio('#ff0000', '#ffffff') - 3.998477) < 0.000001);
  const [text] = read('paragraph', { color: '#74777b' });
  assert.equal(text.ratio.toFixed(2), '4.50');
  assert.ok(text.ratio < 4.5);
  assert.ok(ratio(text.patch.color, '#ffffff') >= 4.5);
});

test('Text thresholds respect rendered size, boldness and fixed-size labels', () => {
  const minimums = (type, style) => read(type, style).map(p => p.min);
  assert.deepEqual(minimums('paragraph', { size: 23 }), [4.5]);
  assert.deepEqual(minimums('paragraph', { size: 24 }), [3]);
  assert.deepEqual(minimums('heading', { headingSize: 18 }), [4.5]);
  assert.deepEqual(minimums('heading', { headingSize: 19 }), [3]);
  assert.deepEqual(minimums('quote', { size: 32 }), [3, 4.5]);
  assert.deepEqual(minimums('article', { size: 19 }), [3, 4.5, 3]);
  assert.deepEqual(minimums('button', { size: 19 }), [3]);
  assert.deepEqual(minimums('hero', { size: 32 }), [3, 3, 4.5]);
});

test('Hidden column content and non-text blocks have no spurious warnings', () => {
  for (const type of ['divider', 'spacer', 'image']) assert.deepEqual(read(type), []);
  const labels = (left, right) => read('columns', { left, right, reversed: true }).map(p => p.label);
  assert.deepEqual(labels('image', 'image'), []);
  assert.deepEqual(labels('copy', 'image'), ['Heading', 'Text']);
  assert.deepEqual(labels('image', 'text'), ['Heading', 'Text', 'Link']);
  assert.deepEqual(labels('story', 'story'), ['Heading', 'Text', 'Link']);
});

test('Each fix changes only one foreground, including on dark and midtone surfaces', () => {
  for (const background of ['#181920', '#888888', '#e1c0c2']) {
    const style = { background, color: background, headingColor: background, accent: background };
    for (const { label, patch } of read('article', style)) {
      assert.equal(Object.keys(patch).length, 1);
      const after = read('article', { ...style, ...patch });
      assert.deepEqual(after.filter(p => p.ratio >= p.min).map(p => p.label), [label]);
    }
  }
});

test('Existing drafts keep their authored ink until an explicit, reversible button fix', () => {
  const pack = EmailPacks[1];
  const original = insert(pack, draft(pack), 'button');
  const old = EmailDelivery.project(pack, original);
  assert.equal(old.version, 3);
  const { state } = EmailDelivery.restore(pack, old);
  const [pair] = pairs('button', undefined, state, pack);
  assert.ok(pair.ratio < pair.min);
  assert.deepEqual(pair.patch, { accent: pack.accent });
  const n = pack.sections.length;
  const fixed = EmailStyles.update(pack, state, n, pair.patch);
  const button = s => render(pack, s).mjml.match(/<mj-button [^>]+>Learn more<\/mj-button>/)[0];
  assert.match(button(state), /background-color="#f3a333" color="#ffffff"/);
  assert.match(button(fixed), /background-color="#f3a333" color="#000000"/);
  assert.equal(EmailDelivery.project(pack, fixed).version, 4);
  assert.deepEqual(EmailStyles.reset(pack, fixed, n), original);
  assert.deepEqual(state, original);
  assert.deepEqual(defaults('button', { ...state, accent: '#eeeeee' }, pack), {});
});

test('Every gallery accent yields valid minimal overrides on fresh blocks', async () => {
  for (const { id } of [...EmailCatalog, { id: 'blank' }]) {
    await import('../gallery/packs/' + id + '.js');
    const pack = EmailPacks[id], n = pack.sections.length;
    for (const type of Object.keys(blank.blocks)) {
      const state = insert(pack, draft(pack), type);
      const patch = defaults(type, state, pack);
      const next = EmailStyles.update(pack, state, n, patch);
      const after = pairs(type, next.styles?.[n], next, pack);
      for (const pair of after) {
        assert.ok(pair.ratio >= pair.min, pack.name + ' ' + type + ' ' + pair.label);
        assert.deepEqual(pair.patch, {});
      }
      const failures = pairs(type, undefined, state, pack).filter(pair => pair.ratio < pair.min);
      assert.equal(Object.keys(patch).length, failures.length);
    }
  }
});
