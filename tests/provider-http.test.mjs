import assert from 'node:assert/strict';
import test from 'node:test';
import { providerClient, ProviderError } from '../scripts/provider-http.mjs';

const origin = 'https://mail.example.test';
const auth = 'Bearer private-token';
const safe = error => error instanceof ProviderError && !error.message.includes('private-') && !error.cause;

test('rejects unsafe configuration before any request', () => {
  for (const base of [
    '', 'ftp://example.org', 'http://example.org', 'http://localhost.example.org',
    'https://user:private-pass@example.org', origin + '?private-token', origin + '/#frag',
  ]) assert.throws(() => providerClient(base, auth), safe);
  for (const value of ['', undefined, 'Bearer private-token\nX-Test: value']) {
    assert.throws(() => providerClient(origin, value), safe);
  }
});

test('keeps API subpaths, constrains methods and unwraps data from JSON responses', async () => {
  const calls = [];
  const { request } = providerClient(origin + '/v1/', auth, async (url, init) => {
    calls.push({ url, ...init });
    return Response.json({ data: { id: 5 }, extra: 'private-response' });
  });
  const body = { name: 'Spring' };
  const gets = ['/api/lists?page=2&per_page=50', '/segments?limit=10', '/api/templates?no_body=true', '/api/templates/42'];
  const posts = ['/api/templates', '/templates', '/campaigns', '/api/campaigns'];
  for (const path of gets) assert.deepEqual(await request(path), { id: 5 });
  for (const path of posts) assert.deepEqual(await request(path, body), { id: 5 });
  assert.deepEqual(calls.map(c => c.url), [...gets, ...posts].map(path => origin + '/v1' + path));
  for (const [i, call] of calls.entries()) {
    assert.equal(call.redirect, 'error');
    assert.ok(call.signal instanceof AbortSignal);
    assert.equal(call.headers.Authorization, auth);
    assert.equal(call.method, i < gets.length ? 'GET' : 'POST');
    assert.equal(call.body, i < gets.length ? undefined : JSON.stringify(body));
    if (i >= gets.length) assert.equal(call.headers['Content-Type'], 'application/json');
  }
});

test('uploads use FormData and leave the boundary to fetch', async () => {
  const form = new FormData();
  form.set('file', new Blob(['image']), 'upload.jpg');
  const { request } = providerClient(origin, 'Basic private-token', async (url, { method, headers, body }) => {
    assert.equal(method, 'POST');
    assert.equal(headers.Authorization, 'Basic private-token');
    assert.equal(headers['Content-Type'], undefined);
    assert.equal(body, form);
    return Response.json({ url: '/uploads/image.jpg' });
  });
  for (const route of ['/uploads/image', '/api/media']) {
    assert.deepEqual(await request(route, form), { url: '/uploads/image.jpg' });
  }
});

test('rejects unknown routes, unapproved queries and method changes without fetching', async () => {
  let calls = 0;
  const { request } = providerClient(origin, auth, () => { calls++; });
  for (const path of ['//other.test', '/segments/../send', '/api/templates?all=1', '/api/lists#x', '/campaigns',
    '/api/emails/new', '/api/emails/0', '/api/emails/1/send', '/api/emails/1?contact=1', '/api/files/images/new',
    '/api/templates', '/api/templates/0', '/api/templates/1/preview', '/api/templates/1?x', '/api/templates?no_body=true&x']) {
    await assert.rejects(request(path), safe);
  }
  for (const path of ['/segments', '/api/lists', '/api/templates/1', '/api/templates?no_body=true',
    '/api/emails/1', '/api/emails/1/send', '/api/emails/1/contact/2/send', '/api/emails/new?publish=true',
    '/api/campaigns/1/status', '/campaigns?send=true', 'https://other.test']) {
    await assert.rejects(request(path, {}), safe);
  }
  assert.equal(calls, 0);
});

test('limits streamed JSON and never forwards provider, network or parsing errors', async () => {
  for (const status of [302, 401, 403, 413, 429, 500]) {
    const { request } = providerClient(origin, auth, () => new Response('private-reply', { status }));
    await assert.rejects(request('/segments'), e => safe(e) && e.message.includes(String(status)));
  }
  for (const fetch of [
    () => { throw new Error('private-request'); },
    () => new Response('private-invalid-json'),
    () => Response.json({ success: false, error: 'private-error' }),
    () => new Response(new ReadableStream({
      start(controller) {
        controller.enqueue(Buffer.from('["'));
        controller.enqueue(Buffer.alloc(2 * 1024 * 1024, 97));
        controller.enqueue(Buffer.from('"]'));
        controller.close();
      },
    })),
  ]) await assert.rejects(providerClient(origin, auth, fetch).request('/segments'), safe);
});

test('image paths resolve from the root without sending credentials to image hosts', () => {
  let calls = 0;
  const { imageURL } = providerClient(origin + '/api/v1/', auth, () => { calls++; });
  assert.equal(imageURL('/uploads/test.png'), origin + '/uploads/test.png');
  assert.equal(imageURL('https://cdn.example.org/test.png'), 'https://cdn.example.org/test.png');
  for (const url of [
    '//other.example.org/test.png', 'http://cdn.example.org/test.png', 'data:image/png;base64,abc',
    'https://user:private-token@cdn.example.org/test.png', '/images/a?token=private-token',
    '/x#private-secret', '/images/unsafe(name).jpg', '/x"bad', '/{{ .Token }}', '/{{token}}',
    'https://127.0.0.1/x', 'https://10.0.0.5/x', 'https://[::1]/x', 'https://intranet.local/x',
  ]) assert.throws(() => imageURL(url), safe);
  assert.equal(calls, 0);
  for (const host of ['127.0.0.1', 'localhost', '[::1]']) {
    const local = 'http://' + host + ':9000';
    const client = providerClient(local + '/v1', auth);
    assert.equal(client.imageURL('/a.jpg'), local + '/a.jpg');
    assert.equal(client.imageURL(local + '/a.jpg'), local + '/a.jpg');
  }
});
