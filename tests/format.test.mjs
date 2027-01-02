import test from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { compile } from '../scripts/build.mjs';
import { providerContent } from '../scripts/provider-content.mjs';
import '../gallery/blocks.js';
import '../gallery/packs/common.js';
import '../gallery/packs/account.js';
import '../gallery/checks.js';
import '../gallery/contrast.js';

const { draft, expand, insert, render, transactional } = EmailCore;
const { project, restore, prepare } = EmailDelivery;
const { apply, eligible, links, set, rebase } = EmailFormat;
const { blank, common, account } = EmailPacks;
const href = 'https://example.test/day?a=1&b=2#event';
const bold = { start: 0, end: 3, bold: true };
const roundTrip = (base, state) => restore(base, JSON.parse(JSON.stringify(project(base, state)))).state;

for (const { id, name } of EmailCatalog) {
  await import('../gallery/packs/' + id + '.js');
  const base = EmailPacks[id];
  test('Formatted text compiles and carries through each export for ' + id + ' · ' + name, async () => {
    const initial = draft(base);
    const index = base.fields.findIndex((_, i) => eligible(base, i));
    assert.ok(index >= 0);
    const state = set(initial, index, [{ start: 4, end: 10, bold: true, italic: true, href }]);
    state.values[index] = 'See Friday & Saturday';
    assert.equal(project(base, state).version, 5);
    assert.deepEqual(roundTrip(base, state), state);
    const files = EmailCore.files(base, state, common);
    const html = files['index.html'], mjml = files['template.mjml'];
    const rebuilt = await compile(mjml, fileURLToPath(new URL('../src/' + id + '.mjml', import.meta.url)));
    assert.ok(rebuilt === html, 'Recompiled MJML must produce the same HTML');
    const outputs = [{ html, text: files['message.txt'] }, prepare(base, state)];
    if (transactional(id)) outputs.push(prepare(base, state, 0, true));
    for (const provider of ['plunk', 'listmonk', 'mautic']) {
      outputs.push(providerContent(provider, 'template', base, state));
      if (!transactional(id) && provider !== 'mautic') outputs.push(providerContent(provider, 'campaign', base, state));
    }
    const expected = /See <a href="https:\/\/example\.test\/day\?a=1&amp;b=2#event" [^>]+><strong><em>Friday<\/em><\/strong><\/a> &amp; Saturday/;
    assert.match(mjml, expected);
    for (const output of outputs) {
      assert.match(output.html, expected);
      assert.ok(output.text.includes('See Friday (' + href + ') & Saturday'));
      assert.doesNotMatch(output.html, /data-field=|data-inline|contenteditable/);
    }
    assert.ok(!render(base, state, true).html.includes('https://example.test/day'));
    assert.equal(project(base, set(state, index, [])).version, 1);
    assert.ok(!initial.marks);
  });
}

test('Partial overlaps keep one anchor, including when a style splits the label', () => {
  const linked = apply([], 1, 8, 'href', href);
  const two = apply(apply(linked, 0, 3, 'bold', true), 2, 6, 'italic', true);
  assert.deepEqual(links(two), linked);
  assert.equal(EmailFormat.active(two, 1, 8, 'href'), href);
  assert.equal(EmailFormat.active(two, 0, 8, 'bold'), false);
  const html = EmailFormat.html('ABCDEF&<\n!', two);
  assert.equal(html.match(/<a /g).length, 1);
  assert.match(html, /<strong><em>C<\/em><\/strong><em>DEF<\/em>&amp;&lt;<\/a><br\/>!/);
  const cleared = apply(two, 2, 5, 'clear');
  assert.deepEqual(links(cleared), [{ start: 1, end: 2, href }, { start: 5, end: 8, href }]);
  assert.deepEqual(apply(apply(two, 0, 8, 'href', ''), 2, 6, 'italic', false), [bold]);
});

test('Plain text edits preserve surrounding runs and respect emoji boundaries', () => {
  const range = [{ start: 1, end: 5, italic: true, href }];
  assert.deepEqual(rebase(range, 'AB😀CD', 'AB👋CD'), range);
  assert.deepEqual(rebase(range, 'AB😀CD', 'AB😀!CD'), [{ ...range[0], end: 6 }]);
  assert.deepEqual(rebase(range, 'AB😀CD', 'A!B😀CD'), [{ ...range[0], start: 2, end: 6 }]);
  assert.deepEqual(rebase(range, 'AB😀CD', 'AD'), []);
  const base = EmailPacks[42];
  const state = set(draft(base), 3, [bold]);
  const next = EmailCore.withPreset(base, state, 1);
  assert.equal(EmailCore.presetIndex(base, roundTrip(base, next)), 1);
  assert.deepEqual(state.marks[3], [bold]);
});

test('Only safe field types, offsets, properties and URL schemes survive restore', () => {
  const base = EmailPacks[42];
  const s = draft(base);
  s.values[11] = 'Hi 😃 <img onerror=alert(1)>';
  const safe = set(s, 11, [bold]);
  assert.match(render(base, safe).html, /<strong>Hi <\/strong>😃 &lt;img onerror=alert\(1\)&gt;/);
  for (const value of ['#', '/relative', 'javascript:foo', 'https://example.test/"', 'data:image/gif,x',
    'https://example.test/{{action_url}}', 'https://user:pw@example.test', 'tel:123\n456', 'mailto:']) {
    assert.throws(() => roundTrip(base, set(s, 11, [{ ...bold, href: value }])), /formatting/);
  }
  for (const list of [[{ ...bold, start: -1 }], [{ ...bold, end: 4 }], [{ ...bold, end: 99 }],
    [{ ...bold, style: 'color:red' }], [{ ...bold, italic: 1 }], [bold, bold], [null], [{}]]) {
    assert.throws(() => roundTrip(base, set(s, 11, list)), /formatting/);
  }
  for (const value of ['mailto:name@example.test', 'tel:+12345', href]) assert.ok(EmailFormat.validURL(value));
  for (const field of [0, 1, 999, '__proto__', base.fields.findIndex(f => f.type === 'button')]) {
    assert.throws(() => roundTrip(base, { ...s, marks: { [field]: [bold] } }), /formatting/);
  }
  assert.throws(() => restore(base, { ...project(base, safe), version: 4 }), /incompatible/);
  const kit = { brand: 'A', accent: '#220022', headings: 'sans', destination: 'supabase', messages: AccountKit.defaults };
  assert.throws(() => roundTrip(account, set(kit, 3, [bold])), /incompatible/);
  const reset = EmailPacks[23];
  assert.ok(!eligible(reset, EmailCore.actionFields(reset).fallback));
  for (const { id } of EmailCatalog) {
    const pack = EmailPacks[id];
    pack.fields.forEach((f, index) => {
      if (!eligible(pack, index)) return;
      assert.equal(f.type, 'copy');
      assert.ok(!f.branded && f.section !== pack.otpSection && !/^footer/i.test(pack.sections[f.section]));
      const part = pack.html[f.section + 1].split('WB_FIELD_' + index + '_END')[0];
      assert.doesNotMatch(part, /<a\b[^>]*>(?:(?!<\/a>)[\s\S])*$/i);
    });
  }
});

test('Smart Checks identify an inline link whose label was erased', () => {
  const base = EmailPacks[42];
  const state = set(draft(base), 11, [{ start: 0, end: 3, href }]);
  state.values[11] = '   Read more';
  const report = EmailChecks.inspect(base, state);
  assert.ok(report.items.some(item => item.field === 11 && item.title === 'Give the link a label.'));
});

test('Columns, duplication, deletion and reusable blocks remap the formatted field', () => {
  const state = insert(blank, draft(blank), 'columns');
  const layout = expand(blank, state);
  const index = layout.fields.findIndex((f, i) => f.section === 1 && eligible(layout, i));
  state.values[index] = 'Art show';
  const original = set(state, index, [{ ...bold, href }]);
  const hidden = EmailStyles.update(blank, original, 1, { left: 'image' });
  assert.doesNotMatch(render(blank, roundTrip(blank, hidden)).html, /Art show|example\.test/);
  const visible = EmailStyles.swap(blank, EmailStyles.update(blank, hidden, 1, { left: 'story' }), 1);
  const twice = EmailCore.duplicate(blank, visible, 1);
  assert.equal(render(blank, twice).html.match(/<strong>Art<\/strong>/g).length, 2);
  const once = EmailCore.removeCopy(blank, twice, 1);
  assert.deepEqual(roundTrip(blank, once), visible);
  const saved = EmailBlocks.capture(blank, once, 1);
  assert.equal(saved.version, 3);
  const base = EmailPacks[42];
  assert.match(render(base, EmailBlocks.apply(base, draft(base), saved)).html, /<strong>Art<\/strong>/);
  saved.fields.find(f => f.marks).marks[0].href = 'javascript:bad';
  assert.throws(() => EmailBlocks.apply(base, draft(base), saved), /formatting/);
  assert.equal(original.marks[index][0].href, href);
});
