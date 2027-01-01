// Compare trusted browser fragments with a fresh strict MJML compilation.
// This catches both responsive styles in the head and Outlook table widths.
import test from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { compile } from '../scripts/build.mjs';
import { providerContent } from '../scripts/provider-content.mjs';
import '../gallery/blocks.js';
import '../gallery/packs/common.js';
import '../gallery/packs/account.js';
import '../gallery/worker.js';

const { EmailCore, EmailPacks, EmailCatalog, EmailDelivery, EmailBlocks, EmailStyles } = globalThis;
const { insert, draft, expand, render, duplicate, removeCopy } = EmailCore;
const { update, swap, paint, palette } = EmailStyles;
const { project, restore, transactional, prepare } = EmailDelivery;
const { blank, common } = EmailPacks;
const types = Object.keys(blank.blocks);
const roundTrip = (base, state) => restore(base, JSON.parse(JSON.stringify(project(base, state)))).state;

async function rebuild(base, html, mjml) {
  const name = base.id === 'blank' ? 'kits/blank' : base.id;
  const compiled = await compile(mjml, fileURLToPath(new URL('../src/' + name + '.mjml', import.meta.url)));
  assert.equal(compiled, html);
  assert.doesNotMatch(html + mjml, /WB_(?:FIELD|HEX|STYLE|ROW)|\bundefined\b|NaNpx|contenteditable/);
}

for (const { id } of [...EmailCatalog, { id: 'blank' }]) {
  await import('../gallery/packs/' + id + '.js');
  const base = EmailPacks[id];
  test('Responsive blocks, palette and exports with ' + base.name, async () => {
    let state = draft(base);
    if (id === 'blank') state.values[0] = 'An open studio';
    assert.ok(palette(base).length);
    for (const [i, key] of palette(base).entries()) state = paint(base, state, key, '#1020' + (i + 10));
    for (const type of types) {
      state = insert(base, state, type);
      const candidates = { ratio: +id % 2 ? 40 : 60, gap: 13, left: 'story', right: 'text',
        lineHeight: 1.9, font: 'mono', size: 22, headingSize: 37, background: '#bada55', headingColor: '#feedcb',
        color: '#349856', accent: '#CCFFBB', radius: 21, top: 1, inset: 45, bottom: 0, align: 'right', height: 87, thickness: 5 };
      const settings = EmailStyles.effective(type, {}, state.accent);
      const patch = Object.fromEntries(Object.entries(candidates).filter(([k]) => Object.hasOwn(settings, k)));
      state = update(base, state, state.order.length - 1, patch);
    }
    const columns = base.sections.length + types.indexOf('columns');
    const slots = expand(base, state).fields.flatMap((f, index) => f.section === columns ? [index] : []);
    assert.equal(slots.length, 12);
    state.values[slots[2]] = 'Pottery & prints';
    state.values[slots[8]] = 'In the workshop';
    state.values[slots[7]] = 'Inactive alt';
    state.values[slots[4]] = 'https://example.test/print';
    if (id !== 'blank') state.order.unshift(...state.order.splice(state.order.indexOf(columns), 1));
    assert.deepEqual(roundTrip(base, state), state);
    assert.equal(project(base, state).version, 4);
    const files = EmailCore.files(base, state, common);
    await rebuild(base, files['index.html'], files['template.mjml']);
    assert.match(files['index.html'], /Pottery &amp; prints/);
    assert.doesNotMatch(files['index.html'], /Inactive alt/);
    assert.match(files['index.html'], /border-top:solid 5px #349856/);
    assert.match(files['index.html'], /font-family:Courier New, monospace;font-size:37px/);
    assert.match(files['index.html'], /background:#bada55/);
    assert.match(files['index.html'], /color:#feedcb/);
    assert.match(files['index.html'], /background:#CCFFBB;color:#000000/);
    assert.match(files['message.txt'], /Pottery & prints[\s\S]+https:\/\/example.test\/print[\s\S]+In the workshop/);
    assert.ok(files['images/workbench-photo.jpg'] && !files['images/workbench-studio.jpg']);
    const tx = transactional(id);
    for (const provider of ['plunk', 'listmonk', 'mautic']) {
      const out = providerContent(provider, tx || provider === 'mautic' ? 'template' : 'campaign', base, state);
      assert.match(out.html, /In the workshop/);
      assert.doesNotMatch(out.html, /Inactive alt/);
      assert.match(out.html, tx ? (id === 34 ? /otp_code/ : /action_url/) : /unsubscribe/i);
      assert.equal(out.images.filter(i => i.path.startsWith('images/workbench-')).length, 1);
    }
    const message = prepare(base, state);
    assert.match(message.html, /src="cid:/);
    assert.ok(message.attachments.some(a => a.filename === 'workbench-photo.jpg'));
    if (tx) {
      const worker = WorkerExport.files([prepare(base, state, 0, true)], common.license);
      assert.match(worker['messages.json'], /In the workshop/);
    } else assert.throws(() => prepare(base, state, 0, true), /transactional/);
  });
}

test('Column modes, swapping, visibility and irregular gutters keep the correct media rules', async () => {
  let state = insert(blank, draft(blank), 'columns');
  const modes = ['story', 'text', 'copy', 'image'];
  for (const ratio of [40, 50, 60]) for (const left of modes) for (const right of modes) {
    const next = update(blank, state, 1, { left, right, ratio, gap: ratio === 50 ? 0 : 39, inset: 47 });
    const output = render(blank, next);
    const images = [left, right].filter(x => ['story', 'image'].includes(x)).length;
    assert.equal(output.images.size, images);
    assert.equal(output.active.filter(f => f.section === 1 && f.type === 'link').length,
      [left, right].filter(x => ['story', 'text'].includes(x)).length);
    await rebuild(blank, output.html, output.mjml);
    state = swap(blank, next, 1);
  }
  state = insert(blank, state, 'columns', 1);
  state = update(blank, state, 2, { ratio: 50, left: 'image', right: 'text' });
  for (const hidden of [[], [1], [2], [1, 2]]) {
    const { html, mjml } = render(blank, { ...state, hidden });
    await rebuild(blank, html, mjml);
  }
});

test('Moving, duplicating, removing and saving a pair preserves the right style, fields and upload', () => {
  const base = EmailPacks[47];
  let state = insert(blank, insert(blank, draft(blank), 'hero'), 'columns');
  const first = expand(blank, state).fields.findIndex(f => f.section === 2);
  const bytes = blank.assets['images/workbench-photo.jpg'];
  state.uploads[first] = { path: 'images/custom-' + first + '.jpg', type: 'image/jpeg', data: bytes };
  state.values[first + 8] = 'Second heading';
  state.values[first + 4] = 'https://example.test/hidden';
  state = update(blank, state, 1, { top: 42 });
  state = update(blank, state, 2, { ratio: 60, headingSize: 33, left: 'image', right: 'text', gap: 34 });
  state = swap(blank, state, 2);
  const block = EmailBlocks.capture(blank, state, 2);
  assert.equal(block.version, 2);
  const copy = duplicate(blank, state, 2);
  const removed = removeCopy(blank, update(blank, copy, 3, { ratio: 40 }), 1);
  assert.equal(removed.styles[1].ratio, 60);
  assert.equal(removed.styles[2].ratio, 40);
  assert.deepEqual(EmailBlocks.capture(blank, roundTrip(blank, removed), 1), block);
  const inserted = EmailBlocks.apply(base, draft(base), block, 0);
  assert.deepEqual(EmailBlocks.capture(base, roundTrip(base, inserted), base.sections.length), block);
  const result = render(base, inserted);
  assert.match(result.html, /Second heading[\s\S]*images\/custom-\d+.jpg/);
  assert.doesNotMatch(result.html + result.text, /example.test\/hidden|At the studio/);
  const reset = EmailStyles.reset(base, inserted, base.sections.length);
  assert.deepEqual(reset.styles[base.sections.length], { left: 'text', right: 'image', reversed: true });
  const clean = removeCopy(base, reset, base.sections.length);
  assert.deepEqual(clean, draft(base));
});

test('v4 restricts style keys and values to safe types, ranges and compatible sections', () => {
  const state = insert(blank, draft(blank), 'columns');
  const saved = project(blank, state);
  const changed = patch => restore(blank, { ...saved, state: { ...state, ...patch } });
  for (const style of [{ font: 'css' }, { ratio: '60' }, { ratio: 90 }, { gap: -1 }, { top: 81 }, { size: 12.5 },
    { background: 'url(file)' }, { accent: '#fff" onclick' }, { headingSize: 0 }, { lineHeight: 1.25 },
    { right: 'markup' }, { reversed: 1 }, { align: 'inherit' }, { height: 44 }, { color: null }, {}, []]) {
    assert.throws(() => changed({ styles: { 1: style } }), /draft/);
  }
  for (const key of ['0', '01', '2', 'constructor', '__proto__']) {
    assert.throws(() => changed({ styles: { [key]: { top: 3 } } }), /draft/);
  }
  for (const value of [null, [], {}, { '#feedcb': '#ffffff' }, { [palette(blank)[0]]: 'red' }]) {
    assert.throws(() => changed({ palette: value }), /draft/);
  }
  assert.throws(() => restore(blank, { ...saved, version: 3 }));
  assert.equal(project(blank, insert(blank, draft(blank), 'article')).version, 3);
  assert.throws(() => EmailBlocks.apply(blank, state, { ...EmailBlocks.capture(blank, state, 1),
    version: 2, style: { background: 'red' } }), /draft/);
});
