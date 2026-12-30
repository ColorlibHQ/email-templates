import assert from 'node:assert/strict';
import { once } from 'node:events';
import test from 'node:test';
import { createProviders } from '../scripts/providers.mjs';
import { ProviderError } from '../scripts/provider-http.mjs';
import { workbenchServer } from '../scripts/workbench.mjs';
import '../gallery/packs/12.js';
import '../gallery/packs/21.js';
import '../gallery/packs/24.js';
import '../gallery/packs/25.js';

const env = {
  PLUNK_URL: 'https://plunk.example.test', PLUNK_API_KEY: 'sk_private', PLUNK_FROM: 'from@example.test',
  LISTMONK_URL: 'https://lists.example.test', LISTMONK_USER: 'demo', LISTMONK_TOKEN: 'private',
};
const slot = '{{ template "content" . }}';
const template = { operation: 'template', name: 'Launch' };
const campaign = { operation: 'campaign', name: 'Launch' };
const draft = pack => EmailCore.draft(pack);
const segment = { id: 'seg_1', name: 'Customers' };
const list = { id: 8, name: 'Members', status: 'active' };

// Only the workbench test opens a socket, on loopback. All provider HTTP calls
// terminate here, including any unexpected operations.
function mock(...replies) {
  const calls = [];
  const providers = createProviders(env, async (url, { method, headers, body }) => {
    const { origin, pathname, search } = new URL(url);
    calls.push({
      route: method + ' ' + pathname, origin, search, auth: headers.Authorization,
      data: typeof body === 'string' ? JSON.parse(body) : body,
    });
    const reply = replies.shift();
    return reply instanceof Response ? reply : Response.json({ data: reply });
  });
  return { calls, providers };
}

for (const provider of ['plunk', 'listmonk']) {
  const plunk = provider === 'plunk';
  const base = plunk ? env.PLUNK_URL : env.LISTMONK_URL;
  const auth = plunk ? 'Bearer sk_private' : 'Basic ' + Buffer.from('demo:private').toString('base64');
  const audience = plunk ? 'segment:seg_1' : 'list:8';
  const audienceRows = plunk ? [segment] : { results: [list] };

  test(provider + ' uploads once and creates a fresh template and unscheduled campaign', async () => {
    const { calls, providers } = mock(
      { url: '/uploads/hero.jpg' }, { id: plunk ? 'tpl_1' : 9 }, audienceRows,
      ...(plunk ? [] : [[{ id: 77, type: 'campaign', body: slot }]]),
      plunk ? { id: 'c1', status: 'DRAFT' } : { id: 2, status: 'draft', lists: [list] },
    );
    const api = providers[provider], pack = EmailPacks[25], state = draft(pack);
    state.values[0] = 'Release notes';
    const hosted = base + '/uploads/hero.jpg';
    const saved = await api.save(template, pack, state);
    assert.deepEqual(saved.images, [{ path: 'images/hero.jpg', url: hosted }]);
    assert.equal(saved.uploaded, 1);
    const result = await api.save({ ...campaign, audience }, pack, state);
    assert.equal(result.uploaded, 0);
    assert.equal(result.id, plunk ? 'c1' : '2');
    assert.deepEqual(calls.map(c => c.route), plunk
      ? ['POST /uploads/image', 'POST /templates', 'GET /segments', 'POST /campaigns']
      : ['POST /api/media', 'POST /api/templates', 'GET /api/lists', 'GET /api/templates', 'POST /api/campaigns']);
    assert.ok(calls.every(c => c.origin === base && c.auth === auth));
    const file = calls[0].data.get(plunk ? 'image' : 'file');
    assert.equal(file.name, 'hero.jpg');
    assert.equal(file.type, 'image/jpeg');
    assert.ok(Buffer.from(await file.arrayBuffer()).equals(Buffer.from(pack.assets['images/hero.jpg'], 'base64')));
    const { body: design, ...templateFields } = calls[1].data;
    const { body, altbody, ...campaignFields } = calls.at(-1).data;
    for (const html of [design, body]) {
      assert.ok(html.includes(hosted) && !html.includes('images/hero.jpg'));
      assert.ok(html.includes(plunk ? '{{unsubscribeUrl}}' : '{{ UnsubscribeURL }}'));
    }
    const common = { name: 'Launch', subject: 'Release notes', from: env.PLUNK_FROM, type: 'HEADLESS' };
    assert.deepEqual(templateFields, plunk ? common : { name: 'Launch', type: 'campaign' });
    assert.deepEqual(campaignFields, plunk ? { ...common, audienceType: 'SEGMENT', segmentId: segment.id } : {
      name: 'Launch', subject: 'Release notes', lists: [8], template_id: 77,
      type: 'regular', content_type: 'html', messenger: 'email',
    });
    assert.equal(design.includes(slot), !plunk);
    assert.ok(!body.includes(slot));
    if (!plunk) assert.ok(altbody.includes('{{ UnsubscribeURL }}'));
  });

  test(provider + ' rechecks audiences before uploads and rejects unsupported actions', async () => {
    const { calls, providers } = mock(audienceRows, plunk ? [] : [{ ...list, status: 'archived' }]);
    const api = providers[provider], pack = EmailPacks[25], state = draft(pack);
    assert.equal((await api.audiences())[0].id, audience);
    await assert.rejects(api.save({ ...campaign, audience }, pack, state), /audience/);
    await assert.rejects(api.save({ ...template, audience }, pack, state), /audience/);
    await assert.rejects(api.save({ operation: 'send' }, pack, state), ProviderError);
    await assert.rejects(api.save({ ...campaign, audience }, EmailPacks[21], draft(EmailPacks[21])), /transactional/);
    assert.equal(calls.length, 2);
    assert.ok(calls.every(c => c.route.startsWith('GET ')));
  });

  test(provider + ' retains completed uploads after a partial failure', async () => {
    const { calls, providers } = mock({ url: '/a.jpg' }, new Response('private-reply', { status: 413 }), { url: '/b.jpg' });
    const pack = EmailPacks[12], state = draft(pack);
    const upload = () => providers[provider].save({ operation: 'images' }, pack, state);
    await assert.rejects(upload(), err => err instanceof ProviderError &&
      /1 image.*413/.test(err.message) && !err.message.includes('private'));
    const retry = await upload();
    assert.equal(retry.uploaded, 1);
    assert.deepEqual(retry.images.map(i => i.url), [base + '/a.jpg', base + '/b.jpg']);
    assert.equal((await upload()).uploaded, 0);
    assert.equal(calls.length, 3);
  });
}

test('listmonk lists metadata and checks the wrapper body before reusing a template', async () => {
  const { calls, providers } = mock([list], [
    { id: 11, type: 'campaign', name: 'Newsletter' },
    { id: 12, type: 'campaign', is_default: true },
    { id: 14, type: 'tx', name: 'Workbench HTML' },
    { id: 15, type: 'campaign', name: 'Workbench HTML' },
  ], { id: 12, type: 'campaign', body: '<div>' + slot + '</div>' },
  { id: 15, type: 'campaign', body: slot }, { id: 31, status: 'draft' });
  const pack = EmailPacks[24];
  await providers.listmonk.save({ ...campaign, audience: 'list:8' }, pack, draft(pack));
  assert.equal(calls[1].search, '?no_body=true');
  assert.deepEqual(calls.map(c => c.route), [
    'GET /api/lists', 'GET /api/templates', 'GET /api/templates/12', 'GET /api/templates/15', 'POST /api/campaigns',
  ]);
  assert.equal(calls.at(-1).data.template_id, 15);
});

test('listmonk refuses a mismatched template before saving a campaign', async () => {
  const { calls, providers } = mock([list], [{ id: 5, type: 'campaign', name: 'Workbench HTML' }],
    { id: 17, type: 'campaign', body: slot });
  const pack = EmailPacks[24];
  await assert.rejects(providers.listmonk.save({ ...campaign, audience: 'list:8' }, pack, draft(pack)), /verify/);
  assert.ok(calls.every(c => c.route.startsWith('GET ')));
});

test('listmonk creates a passthrough wrapper only when missing and checks draft status', async () => {
  const { calls, providers } = mock([list], [{ id: 12, type: 'campaign', body: '<div>' + slot + '</div>' }],
    { id: 13 }, { id: 14, status: 'scheduled', send_at: 'later' });
  const pack = EmailPacks[24];
  await assert.rejects(providers.listmonk.save({ ...campaign, audience: 'list:8' }, pack, draft(pack)), ProviderError);
  assert.deepEqual(calls[2].data, { name: 'Workbench HTML', type: 'campaign', body: slot });
  assert.equal(calls[3].data.template_id, 13);
});

test('Plunk all-contacts requires explicit choice and does not report a non-draft as saved', async () => {
  const { calls, providers } = mock({ id: 'c2', status: 'SCHEDULED' });
  const pack = EmailPacks[24];
  await assert.rejects(providers.plunk.save(campaign, pack, draft(pack)), /audience/);
  await assert.rejects(providers.plunk.save({ ...campaign, audience: 'all' }, pack, draft(pack)), /before retrying/);
  assert.deepEqual(calls.map(c => c.route), ['POST /campaigns']);
  assert.equal(calls[0].data.audienceType, 'ALL');
  assert.ok(!Object.hasOwn(calls[0].data, 'segmentId'));
});

test('Plunk checks the saved audience and schedule before confirming a draft', async () => {
  const pack = EmailPacks[24];
  const options = { ...campaign, audience: 'segment:' + segment.id };
  const expected = { id: 'c2', status: 'DRAFT', audienceType: 'SEGMENT', segmentId: segment.id };
  for (const mismatch of [{ scheduledFor: 'later' }, { audienceType: 'ALL' }, { segmentId: 'other' }]) {
    const { providers } = mock([segment], { ...expected, ...mismatch });
    await assert.rejects(providers.plunk.save(options, pack, draft(pack)), /Save unconfirmed/);
  }
});

test('loopback provider API authorizes the request and rebuilds only validated draft fields', async t => {
  const { calls, providers } = mock({ id: 'tpl_2' }, { id: 21 }, new Response('private-error', { status: 401 }));
  const server = workbenchServer({}, providers);
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => server.close());
  const origin = 'http://127.0.0.1:' + server.address().port;
  const html = await (await fetch(origin)).text();
  const settings = Buffer.from(html.match(/name="local-workbench" content="([^"]+)"/)[1], 'base64').toString();
  assert.doesNotMatch(settings, /private|Bearer |Basic /);
  const post = (body, headers) => fetch(origin + '/api/provider', {
    method: 'POST', body: JSON.stringify(body),
    headers: { origin, 'content-type': 'application/json', 'x-workbench-token': JSON.parse(settings).token, ...headers },
  });
  const pack = EmailPacks[21], state = draft(pack);
  state.brand = 'Maple & Co';
  const project = EmailDelivery.project(pack, { ...state, html: 'untrusted' });
  const input = {
    ...template, provider: 'plunk', project, url: 'https://other.invalid', from: 'untrusted',
    body: 'untrusted', to: 'untrusted', status: 'SENT', send_at: 'now', id: 42,
  };
  assert.equal((await post(input, { origin: 'https://other.invalid' })).status, 403);
  assert.equal((await post(input, { 'x-workbench-token': 'wrong' })).status, 403);
  assert.equal((await post(input, { 'content-type': 'text/plain' })).status, 415);
  assert.equal((await post({ ...input, provider: '__proto__' })).status, 400);
  assert.equal((await post({ ...input, project: { ...project, layout: 'invalid' } })).status, 400);
  assert.deepEqual(calls, []);
  for (const provider of ['plunk', 'listmonk']) {
    const response = await post({ ...input, provider });
    assert.equal(response.status, 200);
    const { body, ...fields } = calls.at(-1).data;
    assert.ok(body.includes('Maple &amp; Co') && !body.includes('untrusted'));
    assert.deepEqual(fields, { name: 'Launch', subject: 'Welcome to Maple & Co',
      ...(provider === 'plunk' ? { type: 'TRANSACTIONAL', from: env.PLUNK_FROM } : { type: 'tx' }) });
  }
  const denied = await post({ provider: 'plunk', operation: 'audiences' });
  assert.equal(denied.status, 502);
  const { message } = await denied.json();
  assert.match(message, /401/);
  assert.doesNotMatch(message, /private/);
});
