import assert from 'node:assert/strict';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { compile } from '../scripts/build.mjs';
import { providerContent } from '../scripts/provider-content.mjs';
import '../gallery/blocks.js';
import '../gallery/packs/common.js';
import '../gallery/packs/account.js';

const { EmailCore, EmailBlocks, EmailDelivery, EmailPacks, EmailCatalog } = globalThis;
const { draft, expand, insert, duplicate, removeCopy, render } = EmailCore;
const { project, restore, prepare, transactional } = EmailDelivery;
const { blank, common } = EmailPacks;
const types = ['heading', 'paragraph', 'image', 'button', 'article', 'divider'];
const photo = 'images/workbench-photo.jpg';
const clone = value => JSON.parse(JSON.stringify(value));
const roundTrip = (base, state) => restore(base, clone(project(base, state))).state;

for (const { id } of [...EmailCatalog, { id: 'blank' }]) {
  await import('../gallery/packs/' + id + '.js');
  const base = EmailPacks[id];
  test('Shared blocks rebuild and export with ' + base.name, async () => {
    let state = draft(base);
    if (id !== 'blank') state = duplicate(base, state, base.sections.findIndex((_, i) => EmailCore.repeatable(base, i)));
    for (const type of types) state = insert(base, state, type);
    const layout = expand(base, state);
    state.accent = '#fefefe';
    if (id === 'blank') {
      assert.equal(state.order.at(-1), 0);
      assert.equal(render(base, state).subject, '');
      state.values[0] = 'Open house';
    }
    const heading = layout.fields.findIndex(f => f.section === layout.sections.length - types.length);
    state.values[heading] = 'Studio & friends <welcome>';
    assert.deepEqual(roundTrip(base, state), state);
    assert.equal(project(base, state).version, 3);
    const files = EmailCore.files(base, state, common);
    const html = files['index.html'];
    const source = id === 'blank' ? 'kits/blank' : id;
    const path = fileURLToPath(new URL('../src/' + source + '.mjml', import.meta.url));
    assert.equal(await compile(files['template.mjml'], path), html);
    assert.match(html, /Studio &amp; friends &lt;welcome&gt;/);
    assert.match(files['message.txt'], /Studio & friends <welcome>/);
    assert.doesNotMatch(html, /WB_FIELD_|data-section=|contenteditable/);
    assert.equal(Buffer.from(files[photo]).toString('base64'), blank.assets[photo]);
    const message = prepare(base, state);
    const attachments = message.attachments.filter(f => f.filename === photo.slice(7));
    assert.equal(attachments.length, 1);
    assert.equal(message.html.split('cid:' + attachments[0].cid).length, 3);
    if (transactional(id)) {
      assert.match(prepare(base, state, 0, true).html, id === 34 ? /{{otp_code}}/ : /{{action_url}}/);
    } else assert.throws(() => prepare(base, state, 0, true), /transactional/);
    for (const provider of ['plunk', 'listmonk', 'mautic']) {
      const out = providerContent(provider, transactional(id) || provider === 'mautic' ? 'template' : 'campaign', base, state);
      assert.equal(out.images.filter(f => f.path === photo).length, 1);
      assert.match(out.text, /Studio & friends <welcome>/);
      if (!transactional(id)) assert.match(out.html, /unsubscribe/i);
    }
  });
}

test('Reusable sections contain only their own inputs, rebind images and keep independent copies', () => {
  const start = insert(blank, draft(blank), 'article');
  const i = blank.fields.length;
  const data = EmailPacks[10].assets['images/email.png'];
  start.values[0] = 'Private inbox details';
  start.values[i + 2] = 'Feature <title>';
  start.uploads[i] = { path: 'images/custom-' + i + '.png', data, type: 'image/png' };
  const block = clone(EmailBlocks.capture(blank, start, 1));
  assert.doesNotMatch(JSON.stringify(block), /Private inbox|<mj-|<table|Your brand/);
  const target = EmailPacks[47];
  const native = target.sections.findIndex((_, n) => EmailCore.repeatable(target, n));
  const other = EmailBlocks.capture(target, draft(target), native);
  assert.throws(() => EmailBlocks.apply(blank, start, other));
  const state = EmailBlocks.apply(target, draft(target), other);
  const added = EmailBlocks.apply(target, state, block, native);
  const first = target.sections.length;
  assert.equal(added.order[added.order.indexOf(native) + 1], first + 1);
  const duplicateBlock = duplicate(target, added, first + 1);
  const next = removeCopy(target, duplicateBlock, first);
  const j = target.fields.length;
  next.values[j + 2] = 'Independent';
  const restored = roundTrip(target, next);
  assert.equal(restored.uploads[j].path, 'images/custom-' + j + '.png');
  assert.equal(restored.uploads[j].data, data);
  assert.deepEqual(EmailBlocks.capture(target, restored, first + 1), block);
  assert.equal(render(target, restored).html.split('Feature &lt;title&gt;').length, 2);
  assert.throws(() => EmailBlocks.apply(target, state, { ...block, fields: [] }));
  block.fields[0].upload.data = 'AAAA';
  assert.throws(() => EmailBlocks.apply(target, state, block));
});

test('Draft validation protects the footer, trusted block catalog, limits and provider boundaries', () => {
  assert.deepEqual(Object.keys(blank.blocks), [...types, 'columns', 'hero', 'quote', 'callout', 'links', 'spacer']);
  const empty = draft(blank);
  assert.throws(() => prepare(blank, empty), /block/);
  assert.throws(() => providerContent('plunk', 'campaign', blank, empty), /block/);
  assert.throws(() => EmailBlocks.capture(blank, empty, 0));
  assert.throws(() => insert(EmailPacks.account, empty, 'heading'));
  const state = insert(blank, empty, 'heading');
  assert.deepEqual(state.order, [1, 0]);
  assert.throws(() => roundTrip(blank, { ...state, order: [0, 1] }));
  assert.throws(() => roundTrip(blank, { ...state, hidden: [0] }));
  assert.throws(() => restore(blank, { ...project(blank, state), version: 2 }));
  const saved = project(blank, state);
  assert.throws(() => restore(blank, { ...saved, state: { ...state, copies: ['image'] } }));
  for (const source of [0, '0', 'footer', '__proto__', 'constructor', '<script>', {}, null, ['heading']]) {
    assert.throws(() => roundTrip(blank, { ...state, copies: [source] }));
  }
  const full = Array.from({ length: 32 }).reduce(s => insert(blank, s, 'paragraph'), empty);
  assert.deepEqual(roundTrip(blank, full), full);
  assert.throws(() => insert(blank, full, 'divider'));
  assert.throws(() => duplicate(blank, full, 1));
  assert.deepEqual(removeCopy(blank, state, 1), empty);
});
