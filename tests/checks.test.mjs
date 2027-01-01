// Compare the sidebar to the actual no-network export builders, not screenshots.
import test from 'node:test';
import assert from 'node:assert/strict';
import { providerContent } from '../scripts/provider-content.mjs';
import '../gallery/catalog.js';
import '../gallery/contrast.js';
import '../gallery/checks.js';
import '../gallery/packs/account.js';

const { inspect, destinations, breakdown } = EmailChecks;
const { draft, render, insert, expand, transactional } = EmailCore;
const { blank, account } = EmailPacks;
const missing = report => report.items.filter(f => f.missing).length;
const bytes = str => Buffer.byteLength(str);
const placeholders = html => (html.match(/href="#"/g) || []).length;
const platforms = ['plunk', 'listmonk', 'mautic'];

for (const { id, name } of EmailCatalog) {
  await import('../gallery/packs/' + id + '.js');
  const base = EmailPacks[id];
  test('Smart Checks match visible exports for ' + id + ' · ' + name, () => {
    const original = draft(base);
    const variants = base.presets ? base.presets.options.map((_, i) => EmailCore.withPreset(base, original, i)) : [original];
    const pair = insert(base, original, 'columns');
    variants.push(EmailStyles.update(base, pair, base.sections.length, { left: 'image', right: 'text', ratio: 60 }));
    for (const state of variants) {
      const initial = JSON.stringify(state);
      const html = render(base, state).html;
      const source = inspect(base, state);
      assert.equal(source.blocked, false);
      assert.equal(source.bytes, bytes(html));
      assert.equal(missing(source), placeholders(html));
      for (const destination of platforms) {
        const operations = destination === 'mautic' || transactional(id) ? ['template'] : ['template', 'campaign'];
        for (const operation of operations) {
          const report = inspect(base, state, { destination, operation });
          const body = providerContent(destination, operation, base, state).html;
          assert.ok(!report.blocked);
          assert.equal(missing(report), placeholders(body));
          assert.equal(report.bytes, bytes(body));
          assert.equal(report.items.some(i => i.group === 'supply'), transactional(id));
          if (!transactional(id)) {
            const tag = EmailPlatformContent.unsubscribe[destination];
            assert.ok(report.items.some(i => i.group === 'handled' && i.detail.includes(tag)));
          }
        }
      }
      for (const destination of ['mailpit', 'smtp', 'cloudflare', 'worker']) {
        const report = inspect(base, state, { destination });
        if (!Object.hasOwn(destinations(base), destination)) {
          assert.equal(report.blocked, true);
          continue;
        }
        const prepared = EmailDelivery.prepare(base, state, 0, destination === 'worker');
        assert.equal(report.blocked, false);
        assert.equal(report.bytes, bytes(prepared.html));
        assert.equal(missing(report), placeholders(prepared.html));
      }
      assert.equal(JSON.stringify(state), initial);
    }
  });
}

test('A managed button and a real author link can share a template', () => {
  const b = EmailPacks[41], s = draft(b);
  const target = { destination: 'listmonk' };
  const report = inspect(b, s, target);
  assert.equal(missing(report), 1);
  const action = report.items.find(i => i.group === 'supply');
  assert.equal(action.title, 'Join meeting');
  assert.equal(report.items.find(i => i.missing).title, 'Review both layouts');
  s.values[action.field] = 'https://example.test/own-link';
  assert.ok(!inspect(b, s, target).items.some(i => i.group === 'supply'));
  s.values[action.field] = 'javascript:x';
  const invalid = inspect(b, s, target);
  assert.ok(invalid.blocked);
  assert.equal(invalid.items.find(i => i.group === 'block').field, action.field);
  assert.ok(!inspect(b, s).blocked);
});

test('Planned platform footers, OTP values and export limits follow the chosen action', () => {
  const b = EmailPacks[47], s = draft(b);
  const target = { destination: 'plunk' };
  const sub = inspect(b, s, target).items.find(f => f.group === 'handled');
  s.hidden.push(sub.section);
  assert.ok(inspect(b, s, target).items.some(f => f.title === 'Unsubscribe footer'));
  assert.ok(inspect(b, s, { destination: 'mautic', operation: 'campaign' }).blocked);
  const otp = EmailPacks[34];
  for (const destination of ['supabase', 'postmark', 'worker', 'smtp', ...platforms]) {
    const info = inspect(otp, draft(otp), { destination }).items.find(i => i.title === 'Verification code');
    assert.equal(info.group, ['supabase', 'smtp'].includes(destination) ? 'handled' : 'supply');
  }
  const dirty = draft(otp);
  dirty.values[0] = '{{otp_code}}';
  assert.ok(inspect(otp, dirty).blocked);
  const empty = draft(blank);
  assert.ok(inspect(blank, empty, target).blocked);
  assert.ok(inspect(blank, insert(blank, empty, 'heading'), target).blocked);
});

test('Uploaded photos prompt review of stale descriptions, hidden data is never checked or uploaded', () => {
  const s = insert(blank, draft(blank), 'columns');
  const first = blank.fields.length;
  const target = { destination: 'mautic' };
  s.values[0] = 'New work';
  s.uploads[first] = { path: 'images/custom-' + first + '.jpg', type: 'image/jpeg', data: blank.assets['images/workbench-photo.jpg'] };
  const visible = inspect(blank, s, target);
  assert.equal(visible.items.find(i => i.decorative).field, first + 1);
  s.values[first + 1] = '';
  assert.ok(!inspect(blank, s, target).items.some(i => i.decorative));
  s.values[first + 4] = '{{action_url}}';
  assert.ok(inspect(blank, s, target).blocked);
  const hidden = EmailStyles.update(blank, s, 1, { left: 'copy' });
  assert.equal(inspect(blank, hidden, target).blocked, false);
  const body = providerContent('mautic', 'template', blank, hidden);
  assert.equal(body.images.length, 1);
  assert.ok(!body.html.includes('custom-'));
  const restored = EmailDelivery.restore(blank, EmailDelivery.project(blank, hidden)).state;
  assert.deepEqual(restored, hidden);
  assert.ok(inspect(blank, EmailStyles.update(blank, restored, 1, { left: 'story' }), target).blocked);
});

test('Invalid provider syntax, size by section and low contrast stay separate from the draft', () => {
  const b = EmailPacks[1];
  let s = insert(b, draft(b), 'article');
  const n = b.sections.length;
  s.values[0] = '☕ {offer}';
  assert.ok(inspect(b, s, { destination: 'mautic' }).blocked);
  assert.ok(!inspect(b, s, { destination: 'listmonk' }).blocked);
  const report = inspect(b, s);
  const pair = report.items.find(f => f.group === 'contrast' && f.section === n);
  assert.equal(pair.pair, 'Link');
  assert.ok(report.items.some(f => f.title === 'Large HTML'));
  const rows = breakdown(b, s, report.bytes);
  const alone = render(b, { ...s, hidden: [n] });
  assert.equal(rows.find(i => i.section === n).bytes, report.bytes - bytes(alone.html));
  s = EmailStyles.update(b, s, n, pair.patch);
  assert.ok(!inspect(b, s).items.some(i => i.group === 'contrast'));
  const tx = EmailPacks[41], edited = insert(tx, draft(tx), 'paragraph');
  edited.values[expand(tx, edited).fields.length - 1] = '{{action_url}}';
  const worker = { destination: 'worker' };
  assert.ok(inspect(tx, edited, worker).blocked);
  edited.hidden.push(tx.sections.length);
  assert.ok(!inspect(tx, edited, worker).blocked);
});

test('A kit download checks all messages. Platform saves and tests check the selected message only.', () => {
  const state = { brand: 'Harbor', headings: 'sans', accent: '#6045e8', destination: 'supabase',
    messages: structuredClone(AccountKit.defaults) };
  for (const destination of Object.keys(destinations(account))) {
    assert.ok(!inspect(account, state, { destination }).blocked);
  }
  state.messages[2].body = '';
  assert.equal(inspect(account, state).items.find(i => i.group === 'block').message, 2);
  assert.ok(inspect(account, state, { destination: 'worker' }).blocked);
  for (const destination of ['mailpit', 'smtp', 'cloudflare', ...platforms]) {
    assert.equal(inspect(account, state, { destination }).blocked, false);
    assert.equal(inspect(account, state, { destination, message: 2 }).blocked, true);
  }
});

test('Image-only checks ignore mail fields and enforce the total companion upload limit', () => {
  const b = EmailPacks[47], s = draft(b);
  const target = { destination: 'mautic', operation: 'images' };
  s.values[0] = '{not a Mautic token}';
  assert.ok(inspect(b, s, { destination: 'mautic' }).blocked);
  const images = inspect(b, s, target);
  assert.ok(images.imagesOnly && !images.blocked);
  assert.match(images.items[0].detail, /public on Mautic/);
  s.values[6] = 'local-file.jpg';
  assert.equal(inspect(b, s, target).items[0].field, 6);
  s.hidden.push(2);
  s.uploads[6] = { path: 'images/custom-6.jpg', data: 'a'.repeat(EmailDelivery.maxBytes), type: 'image/jpeg' };
  for (const dest of [target, { destination: 'smtp' }]) {
    const report = inspect(b, s, dest);
    assert.ok(report.blocked);
    assert.match(report.items[0].title, /16 MiB/);
  }
  assert.ok(!inspect(b, s).blocked);
});
