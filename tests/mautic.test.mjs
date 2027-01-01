import assert from 'node:assert/strict';
import test from 'node:test';
import { createProviders } from '../scripts/providers.mjs';
import { workbenchServer } from '../scripts/workbench.mjs';
import '../gallery/packs/21.js';
import '../gallery/packs/25.js';

const root = 'https://mail.example.test:8443/studio';
const basic = { MAUTIC_URL: root + '/', MAUTIC_USER: 'editor', MAUTIC_PASSWORD: 'private: secret' };
const bearer = { MAUTIC_URL: root, MAUTIC_ACCESS_TOKEN: 'private-token' };
const template = { operation: 'template', name: 'Spring' };
const { EmailCore, EmailDelivery, EmailPacks } = globalThis;
const photo = EmailPacks[25], notice = EmailPacks[21];
const image = { file: { link: 'https://mail.example.test:8443:8443/studio/media/images/hero.jpg' } };

function mock(env, ...responses) {
  const calls = [];
  const { mautic } = createProviders(env, async (url, { method, headers, body, redirect }) => {
    const data = typeof body === 'string' ? JSON.parse(body) : body;
    calls.push({ url, method, headers, data, redirect });
    const reply = responses.shift();
    if (reply instanceof Response) return reply;
    if (reply === 'read') return Response.json({ email: { ...calls.at(-2).data, id: 7 } });
    return Response.json(reply);
  });
  return { calls, mautic };
}

test('Mautic requires a trusted site root and exactly one authentication method', () => {
  assert.deepEqual(mock({}).mautic.config, { ready: false });
  for (const env of [
    { ...basic, ...bearer }, { ...basic, MAUTIC_USER: 'invalid:name' }, { ...basic, MAUTIC_PASSWORD: '' },
    { ...bearer, MAUTIC_ACCESS_TOKEN: 'bad\nvalue' }, { ...basic, MAUTIC_PASSWORD: 'bad\npassword' },
    ...[undefined, 'http://example.test', 'https://user:pass@example.test', root + '/api/', root + '?key=secret']
      .map(MAUTIC_URL => ({ ...bearer, MAUTIC_URL })),
  ]) assert.deepEqual(mock(env).mautic.config, { ready: false, invalid: true });
});

for (const env of [basic, bearer]) {
  const auth = env === basic ? 'Basic ' + Buffer.from('editor:private: secret').toString('base64') : 'Bearer private-token';
  test('Mautic ' + auth.split(' ')[0] + ' uploads once and reads back an unpublished template', async () => {
    const { mautic, calls } = mock(env, image, { email: { id: 7 } }, 'read');
    const state = EmailCore.draft(photo);
    const url = root + '/media/images/hero.jpg';
    const images = [{ path: 'images/hero.jpg', url }];
    assert.deepEqual(await mautic.save({ operation: 'images' }, photo, state), { images, uploaded: 1 });
    assert.deepEqual(await mautic.save(template, photo, state), { images, uploaded: 0, id: '7' });
    assert.deepEqual(calls.map(c => c.method + ' ' + c.url), [
      'POST ' + root + '/api/files/images/new', 'POST ' + root + '/api/emails/new', 'GET ' + root + '/api/emails/7',
    ]);
    assert.ok(calls.every(c => c.headers.Authorization === auth && c.redirect === 'error'));
    const file = calls[0].data.get('file');
    assert.equal(file.name, 'hero.jpg');
    assert.equal(file.type, 'image/jpeg');
    assert.ok(Buffer.from(await file.arrayBuffer()).equals(Buffer.from(photo.assets['images/hero.jpg'], 'base64')));
    const { customHtml, plainText, ...fields } = calls[1].data;
    assert.deepEqual(fields, {
      emailType: 'template', name: 'Spring', subject: EmailCore.render(photo, state).subject,
      isPublished: false, publicPreview: false,
    });
    assert.ok(customHtml.includes(url) && customHtml.includes('href="{unsubscribe_url}"'));
    assert.ok(plainText.includes('{unsubscribe_url}'));
  });
}

test('Mautic rejects unsafe image links, contacts, campaigns and authored tokens before saving', async () => {
  const { mautic, calls } = mock(bearer, { file: { link: 'https://user:private@example.test/a.jpg' } });
  const state = EmailCore.draft(photo);
  for (const operation of ['campaign', 'audiences', 'send', 'publish', 'schedule']) {
    await assert.rejects(mautic.save({ ...template, operation }, photo, state));
  }
  await assert.rejects(mautic.save({ ...template, audience: 'all' }, photo, state), /audience/);
  await assert.rejects(mautic.save(template, photo, { ...state, brand: '{contactfield=email}' }), /directives/);
  await assert.rejects(mautic.save(template, photo, { ...state, values: { 0: '{unsubscribe_url}' } }), /directives/);
  assert.equal(calls.length, 0);
  await assert.rejects(mautic.save(template, photo, state), /public, permanent/);
  assert.equal(calls.length, 1);
});

test('Mautic fails closed on unknown IDs, publication, previews, scheduling or missing content', async () => {
  for (const id of ['7/send', -1, 0, '7', null]) {
    const { calls, mautic } = mock(bearer, { email: { id } });
    await assert.rejects(mautic.save(template, notice, EmailCore.draft(notice)), /unconfirmed/);
    assert.equal(calls.length, 1);
  }
  const email = { id: 7, emailType: 'template', isPublished: false, publicPreview: false, customHtml: 'body', plainText: 'text' };
  for (const change of [
    { id: 8 }, { emailType: 'list' }, { isPublished: true }, { isPublished: undefined }, { publicPreview: true },
    { publicPreview: undefined }, { publishUp: 'tomorrow' }, { publishDown: 'later' }, { lists: [2] },
    { customHtml: '' }, { plainText: null },
  ]) {
    const { calls, mautic } = mock(bearer, { email }, { email: { ...email, ...change } });
    await assert.rejects(mautic.save(template, notice, EmailCore.draft(notice)), /unconfirmed/);
    assert.equal(calls.length, 2);
  }
});

test('Mautic reports partial saves without retrying, echoing errors or reuploading the same image', async () => {
  const { calls, mautic } = mock(basic, image, { errors: [{ message: 'private' }] },
    { email: { id: 7 } }, new Response('private', { status: 403 }));
  const state = EmailCore.draft(photo);
  await assert.rejects(mautic.save(template, photo, state), e => /1 image uploaded.*rejected/.test(e.message) && !/private/.test(e.message));
  assert.equal(calls.length, 2);
  await assert.rejects(mautic.save(template, photo, state), /Could not verify Mautic email 7/);
  assert.equal(calls.length, 4);
  assert.equal(calls.filter(c => c.data instanceof FormData).length, 1);
});

test('Mautic companion keeps credentials local and ignores untrusted publishing fields', async t => {
  const { mautic, calls } = mock(basic, { email: { id: 7 } }, 'read');
  const app = workbenchServer({}, { mautic });
  await new Promise(resolve => app.listen(0, '127.0.0.1', resolve));
  t.after(() => app.close());
  const origin = 'http://127.0.0.1:' + app.address().port;
  const html = await (await fetch(origin)).text();
  const settings = Buffer.from(html.match(/name="local-workbench" content="([^"]+)"/)[1], 'base64').toString();
  assert.doesNotMatch(settings, /private|editor|Basic |Bearer /);
  const post = data => fetch(origin + '/api/provider', {
    method: 'POST', headers: { origin, 'content-type': 'application/json', 'x-workbench-token': JSON.parse(settings).token },
    body: JSON.stringify({ provider: 'mautic', ...data }),
  });
  assert.equal((await post({ operation: 'audiences' })).status, 400);
  assert.equal(calls.length, 0);
  const project = EmailDelivery.project(notice, EmailCore.draft(notice));
  const result = await post({ ...template, project, url: 'https://other.invalid', customHtml: 'untrusted',
    emailType: 'list', isPublished: true, publicPreview: true, lists: [1], publishUp: 'now', id: 3 });
  assert.equal(result.status, 200);
  assert.deepEqual(await result.json(), { images: [], uploaded: 0, id: '7' });
  assert.equal(calls[0].url, root + '/api/emails/new');
  const { customHtml, plainText, ...fields } = calls[0].data;
  assert.ok(customHtml.includes('{action_url}') && plainText.includes('{action_url}'));
  assert.deepEqual(fields, {
    name: 'Spring', subject: EmailCore.render(notice, EmailCore.draft(notice)).subject,
    emailType: 'template', isPublished: false, publicPreview: false,
  });
});
