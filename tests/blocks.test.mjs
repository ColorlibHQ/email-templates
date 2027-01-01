import assert from 'node:assert/strict';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { compile } from '../scripts/build.mjs';
import { applyImageURLs, localImages, providerContent } from '../scripts/provider-content.mjs';
import '../gallery/catalog.js';
import '../gallery/worker.js';
import '../gallery/packs/common.js';
import '../gallery/packs/account.js';

const { EmailCatalog, EmailCore, EmailDelivery, EmailPacks, WorkerExport } = globalThis;
const { draft, expand, duplicate, removeCopy, repeatable, maxCopies, render } = EmailCore;
const { project, restore, prepare, transactional } = EmailDelivery;
const roundTrip = (base, state) => restore(base, JSON.parse(JSON.stringify(project(base, state)))).state;
const field = (pack, section, type) => pack.fields.findIndex(f => f.section === section && f.type === type);
const { common } = EmailPacks;

for (const { id } of EmailCatalog) {
  await import('../gallery/packs/' + id + '.js');
  const base = EmailPacks[id];
  test('Template ' + id + ' — rebuild and export all repeatable sections', async () => {
    const tx = transactional(id);
    const primary = tx && base.fields.find(f => f.type === 'button')?.section;
    const allowed = [];
    for (const [n, label] of base.sections.entries()) {
      if (n === primary || n === base.otpSection || /^footer/i.test(label) ||
          base.fields.some(f => f.section === n && /unsubscribe|strata\.app\/reset/i.test(f.raw))) {
        assert.equal(repeatable(base, n), false, label);
        assert.throws(() => duplicate(base, draft(base), n));
      }
      if (repeatable(base, n)) allowed.push(n);
    }
    assert.ok(allowed.some(n => base.fields.some(f => f.section === n)));
    while (allowed.length) {
      const batch = allowed.splice(0, maxCopies);
      const state = batch.reduce((s, n) => duplicate(base, s, n), draft(base));
      const pack = expand(base, state);
      assert.deepEqual(state.copies, batch);
      assert.deepEqual(pack.fields.slice(0, base.fields.length), base.fields);
      for (const [offset, n] of batch.entries()) {
        const section = base.sections.length + offset;
        assert.equal(state.order[state.order.indexOf(n) + 1], section);
        const expected = base.fields.filter(f => f.section === n).map(f => ({ ...f, section }));
        assert.deepEqual(pack.fields.filter(f => f.section === section), expected);
      }
      for (const [i, f] of pack.fields.entries()) {
        if (f.section < base.sections.length || f.type === 'image') continue;
        state.values[i] = (f.type === 'link' ? 'https://example.org/' : '') + 'edited-' + i + '-end';
      }
      assert.deepEqual(roundTrip(base, state), state);
      const files = EmailCore.files(base, state, common);
      const html = files['index.html'];
      const path = fileURLToPath(new URL('../src/' + id + '.mjml', import.meta.url));
      assert.equal(await compile(files['template.mjml'], path), html);
      for (const edit of Object.values(state.values)) assert.ok(html.includes(edit), edit);
      assert.doesNotMatch(html, /WB_FIELD_|data-section=/);
      const tag = tx ? (id === 34 ? 'otp_code' : 'action_url') : 'unsubscribe';
      for (const provider of ['plunk', 'listmonk', 'mautic']) {
        const out = providerContent(provider, tx || provider === 'mautic' ? 'template' : 'campaign', base, state);
        const directive = new RegExp((provider === 'mautic' ? '\\{' : '\\{\\{[^{}]*') + tag, 'i');
        assert.match(out.html, directive);
        assert.match(out.text, directive);
        assert.deepEqual(out.images.map(f => f.path).sort(), Object.keys(base.assets).sort());
      }
      if (tx) {
        const message = prepare(base, state, 0, true);
        const json = WorkerExport.files([message], common.license)['messages.json'];
        const { key, ...content } = message;
        assert.deepEqual(JSON.parse(json)[key], content);
        assert.equal(content.html.split('{{' + tag + '}}').length - 1, id === 23 ? 2 : 1);
      }
    }
  });
}

test('Copies of copies keep independent edits, order, visibility and uploaded bytes after removal', () => {
  const base = EmailPacks[7], original = draft(base);
  const first = base.sections.length, article = 2;
  const image = field(base, article, 'image'), label = field(base, article, 'button');
  const data = EmailPacks[10].assets['images/email.png'];
  original.values[label] = 'Original';
  original.uploads[image] = { path: 'images/custom-' + image + '.png', type: 'image/png', data };
  const a = duplicate(base, original, 1); // A shorter section before two article copies.
  const b = duplicate(base, a, article);
  const index = field(expand(base, b), first + 1, 'button');
  b.values[index] = 'Copy & review';
  const c = duplicate(base, b, first + 1);
  const last = field(expand(base, c), first + 2, 'button');
  assert.equal(EmailCore.valueOf(base, c, last), 'Copy & review');
  c.values[last] = 'Latest';
  c.hidden.push(first + 1);
  c.order.reverse();
  const next = removeCopy(base, c, first);
  assert.deepEqual(next.copies, [article, article]);
  assert.deepEqual(next.hidden, [first]);
  assert.deepEqual(next.order.slice(-5), [first + 1, first, article, 1, 0]);
  const pack = expand(base, next);
  const copy = field(pack, first + 1, 'image');
  const path = 'images/custom-' + copy + '.png';
  assert.equal(next.uploads[copy].path, path);
  assert.deepEqual(roundTrip(base, next), next);
  const files = EmailCore.files(base, next, common);
  assert.equal(Buffer.from(files[path]).toString('base64'), data);
  assert.match(files['message.txt'], /Latest[\s\S]+Original/);
  assert.doesNotMatch(files['message.txt'], /Copy & review/);
  assert.ok(prepare(base, next).attachments.some(a => a.filename === path.slice(7) && a.content === data));
  assert.equal(b.values[index], 'Copy & review');
  const fresh = duplicate(base, c, first + 1, true);
  const stock = expand(base, fresh);
  assert.equal(EmailCore.valueOf(base, fresh, field(stock, first + 3, 'button')), base.fields[label].raw);
  assert.equal(fresh.uploads[field(stock, first + 3, 'image')], undefined);
  assert.deepEqual(removeCopy(base, a, first), original);
});

test('Copied hero backgrounds are hosted and links validated in all provider exports', () => {
  const base = EmailPacks[7], state = duplicate(base, draft(base), 0);
  const n = base.sections.length, pack = expand(base, state);
  const link = field(pack, n, 'link'), image = field(pack, n, 'image');
  state.uploads[image] = { path: 'images/custom-' + image + '.png', type: 'image/png', data: 'iVBORw0KGgo=' };
  const urls = new Map(localImages(base, state).map(f => [f.path, 'https://cdn.example.org/' + f.filename]));
  const hosted = urls.get(state.uploads[image].path);
  for (const provider of ['plunk', 'listmonk', 'mautic']) {
    const operation = provider === 'mautic' ? 'template' : 'campaign';
    state.values[link] = 'javascript:unsafe';
    assert.throws(() => providerContent(provider, operation, base, state), /invalid links/);
    state.values[link] = 'https://example.org/copy';
    const out = providerContent(provider, operation, base, state);
    const html = applyImageURLs(out.html, urls);
    assert.ok(html.includes(state.values[link]) && html.includes(hosted));
    assert.ok(html.includes(urls.get(base.fields[field(base, 0, 'image')].raw)));
    assert.doesNotMatch(html, /images\//);
  }
  const preview = render({ ...pack }, state, true);
  assert.equal(preview.html.split('data-section="' + n + '"').length, 2);
  assert.equal(preview.active.length, pack.fields.length);
});

test('Composition is bounded, validated against stock sections, and isolated from v1 and kit drafts', () => {
  const base = EmailPacks[23], original = draft(base), n = base.sections.length;
  const state = duplicate(base, original, 1), saved = project(base, state);
  assert.equal(project(base, original).version, 1);
  assert.equal(saved.version, 2);
  assert.throws(() => restore(base, { ...saved, version: 1 }), /draft/);
  assert.throws(() => removeCopy(base, state, 1));
  for (const copies of [null, {}, [], [n], [1.5], ['1'], [-1], [2], [3], [6], Array(maxCopies + 1).fill(1)]) {
    assert.throws(() => restore(base, { ...saved, state: { ...state, copies } }), /draft/);
  }
  for (const change of [{ order: original.order }, { hidden: [n + 1] }, { values: [] },
    { values: { [expand(base, state).fields.length]: 'outside' } }, { uploads: { [base.fields.length]: {} } }]) {
    assert.throws(() => restore(base, { ...saved, state: { ...state, ...change } }), /draft/);
  }
  const full = Array.from({ length: maxCopies }).reduce(s => duplicate(base, s, 1), original);
  assert.deepEqual(roundTrip(base, full), full);
  assert.throws(() => duplicate(base, full, 1));
  const only = removeCopy(base, { ...state, hidden: original.order }, n);
  assert.deepEqual(only.order.filter(i => !only.hidden.includes(i)), [1]);
  const kit = EmailPacks.account;
  assert.throws(() => restore(kit, project(kit, { ...state, copies: [0] })), /draft/);
});
