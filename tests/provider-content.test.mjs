import assert from 'node:assert/strict';
import test from 'node:test';
import { applyImageURLs, listmonkHTML, localImages, providerContent } from '../scripts/provider-content.mjs';
import '../gallery/catalog.js';
import '../gallery/packs/account.js';

for (const { id } of EmailCatalog) await import('../gallery/packs/' + id + '.js');

const { AccountKit, EmailPacks, EmailCore, EmailDelivery } = globalThis;
const slot = '{{ template "content" . }}';
const providers = {
  mautic: { unsubscribe: '{unsubscribe_url}', action: '{action_url}', link: '{action_url}' },
  listmonk: { unsubscribe: '{{ UnsubscribeURL }}', action: '{{ .Tx.Data.action_url }}', link: '{{ .Tx.Data.action_url }}' },
  plunk: { unsubscribe: '{{unsubscribeUrl}}', action: '{{action_url}}', link: '{{action_url | escape}}' },
};
const draft = id => EmailCore.draft(EmailPacks[id]);
const account = () => ({
  brand: 'A & B', accent: '#245dd5', headings: 'sans', destination: 'supabase',
  messages: structuredClone(AccountKit.defaults),
});

for (const [provider, tags] of Object.entries(providers)) {
  test(provider + ' maps the whole catalog without changing a draft', () => {
    for (const { id } of EmailCatalog) {
      const pack = EmailPacks[id], state = draft(id);
      const tx = [10, 11, 21, 22, 23, 29, 30, 31, 34, 35, 39, 40, 41, 44, 45, 48].includes(id);
      const out = providerContent(provider, 'template', pack, state);
      assert.equal(out.transactional, tx, provider + ' template ' + id);
      assert.equal(out.html.split(slot).length - 1, provider === 'listmonk' && !tx ? 1 : 0);
      if (id === 34) {
        const code = tags.action.replace('action_url', 'otp_code');
        assert.equal(out.html.split(provider === 'plunk' ? '{{otp_code | escape}}' : code).length, 2);
        assert.equal(out.text.split(code).length, 2);
        assert.doesNotMatch(out.html + out.text, /action_url|unsubscribe/i);
        for (const brand of [code, '{{otp_code}}', '{% assign x = 1 %}']) {
          assert.throws(() => providerContent(provider, 'template', pack, { ...state, brand }), /directives/);
        }
      } else {
        assert.ok(out.html.includes('href="' + (tx ? tags.link : tags.unsubscribe) + '"'), 'template ' + id);
        assert.ok(out.text.includes(tx ? tags.action : tags.unsubscribe));
      }
      assert.doesNotMatch(out.html + out.text, /workbench\.invalid|example\.invalid|strata\.app\/reset|cid:/);
      assert.deepEqual(out.images, localImages(pack, state));
      const urls = new Map(out.images.map(f => [f.path, 'https://cdn.example.org/' + f.filename]));
      assert.doesNotMatch(applyImageURLs(out.html, urls), /images\//);
      if (tx) {
        assert.throws(() => providerContent(provider, 'campaign', pack, state), /transactional/);
      } else if (provider === 'mautic') {
        assert.throws(() => providerContent(provider, 'campaign', pack, state), /unpublished templates/);
      } else {
        const campaign = providerContent(provider, 'campaign', pack, state);
        assert.ok(!campaign.html.includes(slot));
        assert.ok(campaign.html.includes(tags.unsubscribe));
        assert.ok(campaign.text.includes(tags.unsubscribe));
      }
      assert.deepEqual(state, draft(id));
    }
  });

  test(provider + ' keeps the private receipt link when payment details are hidden', () => {
    const pack = EmailPacks[48], state = draft(48);
    state.hidden.push(pack.sections.indexOf('Payment details'));
    const out = providerContent(provider, 'template', pack, state);
    assert.ok(out.html.includes('href="' + tags.link + '"') && out.text.includes(tags.action));
    assert.doesNotMatch(out.subject + out.html + out.text, /Willow Press|585\.00|3816|2084/);
  });

  test(provider + ' converts only the selected account message, preserving escaped HTML', () => {
    const state = account();
    assert.deepEqual(localImages(EmailPacks.account, state), []);
    for (const [index, msg] of state.messages.entries()) {
      const out = providerContent(provider, 'template', EmailPacks.account, state, index);
      assert.equal(out.subject, msg.subject.replace('[brand]', state.brand));
      assert.ok(out.transactional && out.html.includes('href="' + tags.link + '"'));
      assert.ok(out.text.includes(tags.action));
      assert.match(out.html, /A &amp; B/);
      assert.doesNotMatch(out.html, /ConfirmationURL|unsubscribe|template "content"/i);
    }
    assert.throws(() => providerContent(provider, 'campaign', EmailPacks.account, state), /transactional/);
  });

  test(provider + ' preserves custom destinations and supplies a missing unsubscribe link', () => {
    const reset = EmailPacks[23], state = draft(23);
    const link = reset.fields.findIndex(f => f.type === 'button') - 1;
    state.values[link] = 'https://login.example.org/change?a=1&b=2';
    const out = providerContent(provider, 'template', reset, state);
    assert.equal(out.html.split('https://login.example.org/change?a=1&amp;b=2').length - 1, 2);
    assert.ok(!out.html.includes(tags.link));
    const pack = EmailPacks[1], marketing = draft(1);
    const unsub = pack.fields.findIndex(f => f.raw === 'Unsubscribe') - 1;
    marketing.values[unsub] = 'https://example.org/settings';
    const custom = providerContent(provider, provider === 'mautic' ? 'template' : 'campaign', pack, marketing);
    assert.ok(custom.html.includes('https://example.org/settings'));
    assert.ok(custom.html.includes(tags.unsubscribe));
    marketing.hidden.push(pack.fields[unsub].section);
    const fallback = providerContent(provider, 'template', pack, marketing);
    assert.equal(fallback.html.split(tags.unsubscribe).length - 1, 1);
    assert.ok(fallback.text.includes(tags.unsubscribe));
    assert.ok(!fallback.html.includes('https://example.org/settings'));
  });
}

test('Only active local assets are exported, independent of subject', () => {
  const pack = EmailPacks[26], state = draft(26);
  const fields = pack.fields.flatMap((f, index) => f.type === 'image' ? [index] : []);
  state.values[0] = '';
  state.values[fields[0]] = 'https://cdn.example.org/remote.jpg';
  const data = 'iVBORw0KGgo=';
  const path = 'images/custom-' + fields[1] + '.png';
  state.uploads[fields[1]] = { path, type: 'image/png', data };
  const clean = EmailDelivery.restore(pack, EmailDelivery.project(pack, state)).state;
  const images = localImages(pack, clean);
  assert.equal(images.length, fields.length - 1);
  assert.deepEqual(images.find(f => f.path === path), {
    path, contentType: 'image/png', filename: path.slice(7), content: data,
  });
  assert.throws(() => providerContent('plunk', 'template', pack, clean), /subject/);
  clean.hidden.push(pack.fields[fields[1]].section);
  assert.ok(!localImages(pack, clean).some(f => f.path === path));
});

test('URL substitution is confined to image references and escapes HTML attributes', () => {
  const url = 'https://assets.example.org/p.png?one=1&two=2';
  const escaped = url.replace('&', '&amp;');
  const html = '<style>.hero { background:url(images/p.png) }</style>' +
    '<img src="images/p.png" alt="images/p.png"><table background="images/p.png">' +
    '<td style="background:url(\'images/p.png\')">url(images/p.png) images/p.png</td></table>' +
    '<!--[if mso]><v:fill src="images/p.png" /><![endif]-->' +
    '<img src="https://elsewhere.example.org/images/p.png">';
  const out = applyImageURLs(html, new Map([['images/p.png', url]]));
  assert.equal(out.split(escaped).length - 1, 4);
  assert.ok(out.includes('url(' + url + ')'));
  assert.ok(out.includes('alt="images/p.png"'));
  assert.ok(out.includes('url(images/p.png) images/p.png</td>'));
  assert.ok(out.includes('https://elsewhere.example.org/images/p.png'));
  assert.throws(() => applyImageURLs(html, new Map()), /image URL/);
});

test('Refuse unsafe image destinations and author-supplied template directives', () => {
  const pack = EmailPacks[1];
  const image = pack.fields.findIndex(f => f.type === 'image');
  for (const value of ['javascript:x', 'data:image/png;base64,abc', 'https://u:p@example.org/a', 'https://example.org/a)', 'https://example.org/{{token}}']) {
    const state = draft(1);
    state.values[image] = value;
    assert.throws(() => localImages(pack, state));
    assert.throws(() => providerContent('listmonk', 'template', pack, state));
    assert.throws(() => applyImageURLs('<img src="images/a.png">', new Map([['images/a.png', value]])));
  }
  for (const expression of ['{{ .Subscriber.Email }}', '{% include "demo" %}', '{{action_url}}', '<% foo %>']) {
    const state = draft(1);
    state.values[0] = expression;
    assert.throws(() => providerContent('listmonk', 'campaign', pack, state), /directives/);
    const kit = account();
    kit.messages[0].body = expression;
    assert.throws(() => providerContent('plunk', 'template', EmailPacks.account, kit));
  }
  const state = draft(1);
  state.values[0] = 'Safe closing braces }}';
  assert.equal(providerContent('plunk', 'campaign', pack, state).subject, state.values[0]);
});

test('listmonk keeps MJML Outlook and VML comments without turning authored text into Safe calls', () => {
  const state = draft(1);
  state.brand = '<!--[if mso]>example<![endif]-->';
  const content = providerContent('listmonk', 'template', EmailPacks[1], state);
  const urls = new Map(content.images.map(f => [f.path, 'https://cdn.example.org/' + f.filename]));
  const html = listmonkHTML(applyImageURLs(content.html, urls));
  assert.ok(html.includes('{{ Safe "<!--[if mso]'));
  assert.ok(html.includes('https://cdn.example.org/bg_1.jpg'));
  assert.ok(html.includes('&lt;!--[if mso]&gt;example'));
  assert.equal(html.split(slot).length, 2);
  assert.throws(() => listmonkHTML('<!--[if mso]>{{ input }}<![endif]-->'), /directives/);
});
