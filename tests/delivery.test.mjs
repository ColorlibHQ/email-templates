import assert from 'node:assert/strict';
import test from 'node:test';
import '../gallery/catalog.js';
import '../gallery/core.js';
import '../gallery/kit.js';
import '../gallery/delivery.js';
import '../gallery/packs/account.js';

const { EmailCatalog, EmailCore, EmailPacks, EmailDelivery, AccountKit } = globalThis;
const { project, restore, prepare, transactional } = EmailDelivery;
const { account } = EmailPacks;
const tag = '{{action_url}}';
const testURL = 'https://example.invalid/workbench-test';
const allowed = [10, 11, 21, 22, 23, 29, 30, 31, 34, 35, 39, 40, 41, 44, 45, 48];
const roundTrip = (pack, state, message) =>
  restore(pack, JSON.parse(JSON.stringify(project(pack, state, message))));
const kit = () => ({
  brand: 'A & B', accent: '#0066ff', headings: 'serif', destination: 'supabase',
  messages: structuredClone(AccountKit.defaults),
});

for (const { id, name } of EmailCatalog) {
  await import('../gallery/packs/' + id + '.js');
  const pack = EmailPacks[id];
  test(name + ' — saved draft, test message and inline assets', () => {
    const state = EmailCore.draft(pack);
    state.brand = 'Maple & Co';
    state.values[0] = 'Update ' + id;
    assert.deepEqual(roundTrip(pack, state), { state, message: 0 });
    const { key, subject, html, text, attachments } = prepare(pack, state);
    assert.equal(key, 'template-' + id);
    assert.equal(subject, state.values[0]);
    assert.ok(text.trim() && !text.includes('<mj-'));
    assert.ok(!html.includes(tag) && !text.includes(tag));
    assert.doesNotMatch(html, /["'(]images\//);
    assert.equal(new Set(attachments.map(file => file.cid)).size, attachments.length);
    assert.equal(attachments.length, Object.keys(pack.assets).length);
    for (const { filename, cid, content, contentType } of attachments) {
      assert.ok(html.includes('cid:' + cid));
      assert.equal(content, pack.assets['images/' + filename]);
      assert.equal(contentType, filename.endsWith('.png') ? 'image/png' : 'image/jpeg');
    }
    assert.equal(transactional(id), allowed.includes(id));
    if (!allowed.includes(id)) {
      assert.throws(() => prepare(pack, state, 0, true), /transactional/);
    }
  });
  if (!allowed.includes(id) || id === 34) continue;
  test('Worker template ' + id + ' — only unedited primary actions use a token', () => {
    const state = EmailCore.draft(pack);
    const button = pack.fields.findIndex(f => f.type === 'button');
    const custom = 'https://example.org/view?a=1&b=2';
    const worker = prepare(pack, state, 0, true);
    assert.equal(worker.html.split('href="' + tag + '"').length, 2);
    assert.ok(worker.text.includes(pack.fields[button].raw + ' (' + tag + ')'));
    const preview = prepare(pack, state);
    for (const part of ['html', 'text']) {
      assert.equal(preview[part], worker[part].replaceAll(tag, testURL));
      if (id === 23) assert.equal(worker[part].split(tag).length, 3, 'Reset fallback should match the button');
    }
    state.values[button - 1] = custom;
    const { html, text } = prepare(pack, state, 0, true);
    assert.ok(!html.includes(tag) && !text.includes(tag));
    assert.ok(html.includes('href="https://example.org/view?a=1&amp;b=2"'));
    assert.ok(text.includes(pack.fields[button].raw + ' (' + custom + ')'));
  });
}

test('OTP tests use a sample and exports require one sender-supplied code', () => {
  const pack = EmailPacks[34], state = EmailCore.draft(pack);
  const worker = prepare(pack, state, 0, true), preview = prepare(pack, state);
  for (const part of ['html', 'text']) {
    assert.equal(worker[part].split('{{otp_code}}').length, 2);
    assert.ok(!worker[part].includes(EmailCore.sampleCode) && !worker[part].includes(tag));
    assert.equal(preview[part], worker[part].replace('{{otp_code}}', EmailCore.sampleCode));
  }
  assert.ok(!pack.fields.some(f => f.raw.includes('{{otp_code}}')));
  assert.throws(() => roundTrip(pack, { ...state, hidden: [pack.otpSection] }), /draft/);
  assert.throws(() => prepare(pack, { ...state, hidden: [pack.otpSection] }), /verification code/);
  state.values[0] = 'Your {{otp_code}}';
  assert.throws(() => prepare(pack, state, 0, true), /verification code/);
  assert.throws(() => prepare(pack, state), /verification code/);
});

test('Incident stages survive draft restoration and keep a dynamic or fixed status link', () => {
  const pack = EmailPacks[40], initial = EmailCore.draft(pack);
  const link = pack.fields.findIndex(f => f.type === 'button') - 1;
  for (const [index, stage] of ['Investigating', 'Monitoring', 'Resolved'].entries()) {
    const state = EmailCore.withPreset(pack, initial, index);
    const saved = roundTrip(pack, state).state;
    assert.equal(EmailCore.presetIndex(pack, saved), index);
    const worker = prepare(pack, saved, 0, true);
    assert.ok(worker.html.includes(stage) && worker.text.includes(stage));
    assert.ok(worker.html.includes(tag) && worker.text.includes(tag));
    saved.values[link] = 'https://status.example.test/incidents/184';
    const custom = prepare(pack, saved, 0, true);
    assert.ok(custom.html.includes(saved.values[link]) && custom.text.includes(saved.values[link]));
    assert.doesNotMatch(custom.html + custom.text, /action_url/);
  }
});

test('Password reset fallback follows the primary URL until edited', () => {
  const pack = EmailPacks[23], state = EmailCore.draft(pack);
  const link = pack.fields.findIndex(f => f.type === 'button') - 1;
  const fallback = pack.fields.findIndex(f => f.raw.startsWith('https://strata.app/reset?'));
  state.values[link] = 'https://example.org/reset?a=1&b=2';
  const { html, text } = prepare(pack, state, 0, true);
  assert.equal(html.split(EmailCore.escape(state.values[link])).length, 3);
  assert.equal(text.split(state.values[link]).length, 3);
  assert.doesNotMatch(text, /strata\.app\/reset/);
  state.values[fallback] = 'https://example.org/backup';
  assert.ok(prepare(pack, state).text.includes(state.values[fallback]));
  state.values[fallback] = tag;
  assert.throws(() => prepare(pack, state, 0, true), /reserved/);
});

test('Restoring accepts editor data only and rejects incompatible drafts', () => {
  const pack = EmailPacks[21], state = EmailCore.draft(pack);
  state.order.reverse();
  state.hidden = [0];
  const saved = project(pack, { ...state, html: 'untrusted', to: 'other@example.org' });
  assert.deepEqual(restore(pack, saved), { state, message: 0 });
  for (const change of [{ id: '22' }, { version: 2 }, { layout: '' }, { message: 1 }]) {
    assert.throws(() => restore(pack, { ...saved, ...change }), /draft/);
  }
  for (const change of [
    { accent: 'red' }, { order: state.order.map(() => 0) }, { hidden: state.order },
    { hidden: [-1] }, { values: { [pack.fields.length]: 'outside' } }, { values: { 0: 'a'.repeat(5001) } },
  ]) assert.throws(() => roundTrip(pack, { ...state, ...change }), /draft/);
});

test('Rejects malformed subjects and manually inserted action tokens', () => {
  const pack = EmailPacks[21], state = EmailCore.draft(pack);
  for (const subject of ['  ', 'Update\r\nAnother line', 'a'.repeat(999)]) {
    state.values[0] = subject;
    assert.throws(() => prepare(pack, state), /subject/);
  }
  state.values[0] = 'Hello ' + tag;
  assert.throws(() => prepare(pack, state, 0, true), /reserved/);
});

test('Uploaded images replace local CID content, while remote or hidden images need no attachment', () => {
  const pack = EmailPacks[11], state = EmailCore.draft(pack);
  const index = pack.fields.findIndex(f => f.type === 'image');
  const data = EmailPacks[10].assets['images/email.png'];
  const filename = 'custom-' + index + '.png';
  const file = { path: 'images/' + filename, type: 'image/png', data };
  state.uploads[index] = file;
  const { html, attachments } = prepare(pack, roundTrip(pack, state).state, 0, true);
  const [{ cid }] = attachments;
  assert.deepEqual(attachments, [{ filename, contentType: file.type, content: data, cid }]);
  assert.ok(html.includes('src="cid:' + cid + '"'));
  for (const change of [{ path: '../test.png' }, { type: 'image/jpeg' }, { data: 'invalid!' }, { data: 'bm90YW5pbWFnZQ==' }]) {
    state.uploads[index] = { ...file, ...change };
    assert.throws(() => roundTrip(pack, state), /draft/);
  }
  delete state.uploads[index];
  state.values[index] = 'https://example.org/image.jpg';
  assert.deepEqual(prepare(pack, state).attachments, []);
  delete state.values[index];
  state.hidden = [pack.fields[index].section];
  const hidden = prepare(pack, state, 0, true);
  assert.deepEqual(hidden.attachments, []);
  assert.ok(!hidden.html.includes(tag));
});

test('Account kit keeps the chosen message and substitutes links for local tests only', () => {
  const state = kit();
  for (const [i, row] of state.messages.entries()) {
    assert.deepEqual(roundTrip(account, state, i), { state, message: i });
    const worker = prepare(account, state, i, true);
    assert.equal(worker.key, row.key);
    assert.equal(worker.subject, row.subject.replace('[brand]', state.brand));
    assert.ok(worker.html.includes('A &amp; B') && worker.text.includes('A & B'));
    assert.ok(worker.html.includes('href="' + tag + '"') && worker.text.includes(tag));
    const preview = prepare(account, state, i);
    assert.equal(preview.html, worker.html.replaceAll(tag, testURL));
    assert.equal(preview.text, worker.text.replaceAll(tag, testURL));
  }
  assert.equal(state.destination, 'supabase');
  assert.throws(() => roundTrip(account, state, state.messages.length), /draft/);
  assert.throws(() => roundTrip(account, { ...state, destination: 'unknown' }), /draft/);
  state.messages[0].body = tag;
  assert.throws(() => prepare(account, state, 0, true), /braces/);
  state.messages[0].key = 'unknown';
  assert.throws(() => roundTrip(account, state), /draft/);
});
