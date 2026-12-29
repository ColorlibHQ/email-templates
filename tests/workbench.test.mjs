// Exercise the real loopback server without connecting to any mail provider.
import assert from 'node:assert/strict';
import test from 'node:test';
import { workbenchServer } from '../scripts/workbench.mjs';
import { createTransports } from '../scripts/transports.mjs';
import '../gallery/packs/1.js';
import '../gallery/packs/10.js';

async function local(t) {
  const calls = [];
  const transports = createTransports({
    CLOUDFLARE_FROM: 'from@example.test', CLOUDFLARE_TO: 'test@example.test',
    CLOUDFLARE_ACCOUNT_ID: 'a'.repeat(32), CLOUDFLARE_API_TOKEN: 'never-show-the-token',
  }, {
    async fetch(url, { body }) {
      calls.push(JSON.parse(body));
      return Response.json({ success: true, result: { queued: ['test@example.test'] } });
    },
    createTransport() { throw new Error('test-only'); },
  });
  const server = workbenchServer(transports);
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => server.close());
  const origin = 'http://127.0.0.1:' + server.address().port;
  const html = await (await fetch(origin)).text();
  const settings = Buffer.from(html.match(/name="local-workbench" content="([^"]+)"/)[1], 'base64').toString();
  assert.ok(!settings.includes('never-show-the-token'));
  const { token, options } = JSON.parse(settings);
  assert.equal(options.cloudflare.to, 'test@example.test');
  function post(input, headers = {}) {
    return fetch(origin + '/api/test', {
      method: 'POST', body: JSON.stringify(input),
      headers: { origin, 'content-type': 'application/json', 'x-workbench-token': token, ...headers },
    });
  }
  return { origin, calls, post };
}

function sample(id) {
  const pack = EmailPacks[id];
  const state = EmailCore.draft(pack);
  state.brand = 'Maple & Co';
  return { provider: 'cloudflare', project: EmailDelivery.project(pack, state) };
}

test('loopback sender serves gallery assets only and rejects bad origins, tokens and requests', async t => {
  const { origin, calls, post } = await local(t);
  for (const path of ['/.env', '/.git/config', '/package.json', '/scripts/workbench.mjs', '/tests/browser.mjs']) {
    assert.equal((await fetch(origin + path)).status, 404);
  }
  assert.equal((await fetch(origin + '/gallery/packs/10.js')).status, 200);
  assert.equal((await post(sample(10), { origin: 'https://other.invalid' })).status, 403);
  assert.equal((await post(sample(10), { 'x-workbench-token': '' })).status, 403);
  assert.equal((await post(sample(10), { 'content-type': 'text/plain' })).status, 415);
  assert.equal((await post({ ...sample(10), provider: '__proto__' })).status, 400);
  assert.equal((await post({ ...sample(10), provider: 'smtp' })).status, 400);
  assert.equal((await post(sample(1))).status, 400);
  assert.equal((await post({ provider: 'cloudflare', project: { id: '../1' } })).status, 400);
  assert.deepEqual(calls, []);
});

test('server rebuilds one test with fixed recipient, sample action and CID image, then limits retries', async t => {
  const { post, calls } = await local(t);
  const input = { ...sample(10), html: 'custom body', to: 'other@example.test' };
  const response = await post(input);
  assert.equal(response.status, 200);
  assert.match((await response.json()).message, /queued/);
  assert.equal((await post(input)).status, 429);
  assert.equal(calls.length, 1);
  const [email] = calls;
  assert.equal(email.to, 'test@example.test');
  assert.match(email.subject, /^\[Test\] .*Maple & Co/);
  assert.match(email.text, /https:\/\/example\.invalid\/workbench-test/);
  assert.ok(email.html.includes('cid:' + email.attachments[0].content_id));
  assert.equal(email.attachments.length, 1);
});
