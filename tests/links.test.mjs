// Compare the staged link map to actual exports without calling any service.
import test from 'node:test';
import assert from 'node:assert/strict';
import { providerContent } from '../scripts/provider-content.mjs';
import '../gallery/catalog.js';
import '../gallery/packs/account.js';
import '../gallery/links.js';

const { collect, apply, transform } = EmailLinks;
const { blank, account } = EmailPacks;
const { draft, render, insert, duplicate, transactional, actionFields } = EmailCore;
const { project, restore, prepare } = EmailDelivery;
const providers = ['plunk', 'listmonk', 'mautic'];
const destination = 'https://docs.example.org/guide';

test('link destinations survive local exports, test payloads and provider drafts across the gallery', async () => {
  for (const { id, name } of EmailCatalog) {
    await import('../gallery/packs/' + id + '.js');
    const pack = EmailPacks[id], state = draft(pack);
    const rows = collect(pack, state);
    const { active } = render(pack, state);
    const expected = active.filter(f => f.type === 'link').map(f => f.index);
    assert.deepEqual(rows.map(row => row.field).sort((a, b) => a - b), expected, name);
    const edits = new Map(rows.filter(r => !r.lock).map(r => [r.id, destination + '/' + r.id + '/']));
    const next = apply(pack, state, edits);
    assert.deepEqual(state, draft(pack));
    assert.deepEqual(restore(pack, project(pack, next)).state, next);
    const { html, mjml } = render(pack, next);
    const outputs = [html, mjml, prepare(pack, next).html];
    if (transactional(id)) outputs.push(prepare(pack, next, 0, true).html);
    for (const provider of providers) {
      outputs.push(providerContent(provider, 'template', pack, next).html);
      if (!transactional(id) && provider !== 'mautic') outputs.push(providerContent(provider, 'campaign', pack, next).html);
    }
    for (const url of edits.values()) {
      for (const output of outputs) assert.ok(output.includes(url), name + ' · missing ' + url);
    }
    const { link } = actionFields(pack);
    if (link >= 0) assert.ok(rows.find(r => r.field === link)?.lock);
    for (const row of rows.filter(r => /unsubscribe/i.test(r.label))) assert.ok(row.lock);
  }
  assert.deepEqual(collect(account, {}), []);
});

test('lists visible links in canvas order and leaves hidden sections and inactive column fields intact', () => {
  let state = insert(blank, draft(blank), 'columns');
  state = duplicate(blank, state, 1);
  state = EmailStyles.update(blank, state, 1, { left: 'image', right: 'image' });
  assert.deepEqual(collect(blank, state).map(r => r.section), [2, 2, 0]);
  state = insert(blank, state, 'links', 1);
  assert.deepEqual(collect(blank, state).map(r => r.section), [3, 3, 3, 2, 2, 0]);
  const rows = collect(blank, state);
  const hidden = { ...state, hidden: [3] };
  assert.throws(() => apply(blank, hidden, new Map([[rows[0].id, destination]])), /selection/);
  const next = apply(blank, hidden, new Map(rows.slice(3, 5).map(r => [r.id, destination])));
  assert.deepEqual(Object.keys(next.values), rows.slice(3, 5).map(r => r.id));
  assert.deepEqual(state.values, {});
});

test('merges adjacent link runs, preserves formatting and edits multiple inline destinations independently', () => {
  const state = insert(blank, draft(blank), 'paragraph');
  const i = blank.fields.length;
  state.values[0] = 'A sample message';
  state.values[i] = 'Read more about our team';
  state.marks = { [i]: [
    { start: 0, end: 4, bold: true, href: destination },
    { start: 4, end: 9, href: destination },
    { start: 16, end: 24, italic: true, href: 'https://example.org/team' },
  ] };
  const rows = collect(blank, state).filter(r => r.mark);
  assert.deepEqual(rows.map(r => r.label), ['Read more', 'our team']);
  const urls = ['https://example.org/start', 'https://example.org/about'];
  const original = structuredClone(state);
  const next = apply(blank, state, new Map(rows.map((r, n) => [r.id, urls[n]])));
  assert.deepEqual(original, state);
  assert.deepEqual(next.marks[i], state.marks[i].map((m, n) => ({ ...m, href: urls[n === 2 ? 1 : 0] })));
  assert.deepEqual(restore(blank, project(blank, next)).state, next);
  const { html, mjml, text } = render(blank, next);
  const outputs = [html, mjml, text, prepare(blank, next).html,
    ...providers.map(p => providerContent(p, 'template', blank, next).html)];
  for (const output of outputs) for (const url of urls) assert.equal(output.split(url).length, 2);
  assert.throws(() => apply(blank, state, new Map([[rows[0].id, '']])), /selection/);
});

test('protects contact, action, opt-out and token URLs even when an edit map is forged', async () => {
  await import('../gallery/packs/41.js');
  const pack = EmailPacks[41], state = draft(pack);
  const change = id => new Map([[id, destination]]);
  assert.throws(() => apply(pack, state, change('8')), /selection/);
  const renamed = draft(blank);
  renamed.values[5] = 'Leave';
  assert.throws(() => apply(blank, renamed, change('4')), /selection/);
  for (const url of ['mailto:hi@example.org', 'tel:+123', 'https://example.org/opt-out',
    'https://example.org/reset-password', 'https://example.org/%76erify/login',
    'https://example.org/?access_token=x', 'https://example.org/?X-Amz-Signature=x']) {
    const source = { ...state, values: { 17: url } };
    assert.ok(collect(pack, source).every(r => r.lock), url);
    assert.equal(transform(url, 'set', { url: destination }), url);
    assert.throws(() => apply(pack, source, change('17')), /selection/);
    assert.throws(() => apply(pack, state, new Map([['17', url]])), /selection/);
  }
  for (const url of ['javascript:alert(1)', '//example.org', 'https://u:p@example.org', 'https://example.org/{id}',
    'https://example.org/a"b', destination.repeat(100), null]) {
    assert.throws(() => apply(pack, state, new Map([['17', url]])), /selection/);
  }
});

test('find and replace is literal and UTM changes preserve other parameters and fragments', () => {
  const url = 'https://example.org/old?ref=old&utm_medium=share&utm_source=site#summary';
  assert.equal(transform(url, 'replace', { find: 'old', with: '$&' }), url.replaceAll('old', () => '$&'));
  const params = { medium: 'email', campaign: 'Tea & cake' };
  const result = transform(url, 'utm', params);
  assert.equal(result, 'https://example.org/old?ref=old&utm_medium=email&utm_source=site&utm_campaign=Tea+%26+cake#summary');
  assert.equal(transform(result, 'utm', params), result);
  assert.equal(transform('', 'utm', params), '');
  assert.equal(transform('', 'set', { url }), url);
});
