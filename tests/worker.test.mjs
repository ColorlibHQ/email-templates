import assert from 'node:assert/strict';
import { timingSafeEqual } from 'node:crypto';
import { after, test } from 'node:test';
import '../gallery/worker.js';
import '../gallery/zip.js';

const auth = {
  key: 'magic-link', subject: 'Sign in',
  html: '<a href="{{action_url}}">Sign in</a><img src="cid:hero">',
  text: 'Sign in {{action_url}}',
  attachments: [{ filename: 'cover.png', contentType: 'image/png', content: 'AP+A', cid: 'hero' }],
};
const receipt = {
  key: 'template-22', subject: 'Receipt',
  html: '<p>Thank you.</p>', text: 'Thank you.', attachments: [],
};
const files = WorkerExport.files([auth, receipt], 'MIT license');

// Load the generated ES module and JSON together, entirely in memory. Node's
// equivalent of Workers' subtle.timingSafeEqual is exposed through node:crypto.
const uri = (type, source) => 'data:' + type + ';base64,' + Buffer.from(source).toString('base64');
const code = files['worker.js'].replace('./messages.json', uri('application/json', files['messages.json']));
const { default: worker } = await import(uri('text/javascript', code));
if (!crypto.subtle.timingSafeEqual) {
  crypto.subtle.timingSafeEqual = timingSafeEqual;
  after(() => { delete crypto.subtle.timingSafeEqual; });
}

const secret = 'a4'.repeat(32);
const to = 'demo+orders@example.com';
const request = { key: auth.key, to, action_url: 'https://auth.example.com/confirm?a=123&token=$&' };
function setup(overrides = {}) {
  const sent = [];
  const env = {
    SEND_SECRET: secret, FROM_EMAIL: 'team@example.com', ACTION_ORIGIN: 'https://auth.example.com',
    EMAIL: { async send(data) { sent.push(data); return { messageId: 'message-1' }; } },
    ...overrides,
  };
  function call(body = request, { method = 'POST', path = '/send', headers = {} } = {}) {
    return worker.fetch(new Request('https://worker.example.com' + path, {
      method,
      headers: { Authorization: 'Bearer ' + secret, 'Content-Type': 'application/json; charset=utf-8', ...headers },
      body: method === 'GET' ? undefined : typeof body === 'string' ? body : JSON.stringify(body),
    }), env);
  }
  return { sent, call };
}

test('Worker downloads contain a local binding, documentation and no configured secrets', () => {
  const config = JSON.parse(files['wrangler.jsonc']);
  assert.deepEqual(config.send_email, [{ name: 'EMAIL' }]);
  assert.deepEqual(config.vars, { FROM_EMAIL: '', ACTION_ORIGIN: '' });
  assert.ok(files[config.main]);
  assert.equal(JSON.parse(files['package.json']).type, 'module');
  assert.equal(files['LICENSE-MIT'], 'MIT license');
  assert.match(files['README.md'], /wrangler secret put SEND_SECRET/);
  assert.match(files['README.md'], /magic-link/);
  assert.match(files['.gitignore'], /\.dev\.vars/);
  assert.ok(EmailZip.create(files).size > files['worker.js'].length);
  assert.throws(() => WorkerExport.files([], ''), /transactional/);
  assert.throws(() => WorkerExport.files([{ ...auth, key: 'template-1' }], ''), /transactional/);
  assert.throws(() => WorkerExport.files([auth, auth], ''), /duplicate/);
  assert.throws(() => WorkerExport.files([{ ...auth, subject: 'Hello\r\nWorld' }], ''), /subject/);
  assert.throws(() => WorkerExport.files([{ ...auth, attachments: Array(33) }], ''), /images/);
});

test('Worker sends one fixed design with an escaped URL and binary CID data', async () => {
  const { sent, call } = setup();
  const response = await call();
  assert.equal(response.status, 202);
  assert.deepEqual(await response.json(), { messageId: 'message-1' });
  assert.deepEqual(sent, [{
    from: 'team@example.com', to, subject: auth.subject,
    html: '<a href="https://auth.example.com/confirm?a=123&amp;token=$&amp;">Sign in</a><img src="cid:hero">',
    text: 'Sign in ' + request.action_url,
    attachments: [{
      filename: 'cover.png', type: 'image/png', disposition: 'inline', contentId: 'hero',
      content: new Uint8Array([0, 255, 128]),
    }],
  }]);
});

test('Static transactional designs require no action URL or origin', async () => {
  const { sent, call } = setup({ ACTION_ORIGIN: '' });
  assert.equal((await call({ to, key: receipt.key })).status, 202);
  assert.equal(sent[0].html, receipt.html);
  assert.equal((await call({ ...request, key: receipt.key })).status, 400);
  assert.equal((await call()).status, 503);
  assert.equal(sent.length, 1);
});

test('Worker requires configured server credentials, authenticated POST and JSON', async () => {
  for (const overrides of [{ SEND_SECRET: '' }, { SEND_SECRET: 'short' }, { FROM_EMAIL: '' }, { EMAIL: undefined }]) {
    const { call, sent } = setup(overrides);
    assert.equal((await call()).status, 503);
    assert.equal(sent.length, 0);
  }
  const { call, sent } = setup();
  for (const Authorization of ['', 'Bearer short', 'Bearer ' + 'b'.repeat(64)]) {
    assert.equal((await call(request, { headers: { Authorization } })).status, 401);
  }
  assert.equal((await call(request, { method: 'GET' })).status, 405);
  assert.equal((await call(request, { path: '/send?name=foo' })).status, 404);
  assert.equal((await call(request, { headers: { 'Content-Type': 'text/plain' } })).status, 415);
  assert.equal((await call('{')).status, 400);
  assert.equal((await call({ ...request, action_url: request.action_url + 'a'.repeat(8200) })).status, 400);
  assert.equal(sent.length, 0);
});

test('Worker rejects extra fields, recipient lists, unrelated links and unknown keys', async () => {
  const { call, sent } = setup();
  const invalid = [
    { key: '__proto__' }, { key: 'template-1' }, { subject: 'Different' }, { html: 'Hello' },
    { from: to }, { bcc: to }, { to: [to] }, { to: to + ',other@example.com' },
    { to: to + '\r\nBcc: other@example.com' }, { to: 'not-an-address' },
    { action_url: undefined }, { action_url: 'http://auth.example.com' },
    { action_url: 'https://auth.example.com:8443' }, { action_url: 'https://auth.example.com.evil.example' },
    { action_url: 'https://other.example@auth.example.com' }, { action_url: 'https://auth.example.com@other.example' },
    { action_url: 'javascript:alert(1)' }, { action_url: [request.action_url] },
  ];
  for (const change of invalid) assert.equal((await call({ ...request, ...change })).status, 400);
  assert.equal(sent.length, 0);
});

test('Provider failures do not disclose the recipient, login URL or credentials', async () => {
  for (const [code, status] of [['E_RATE_LIMIT_EXCEEDED', 429], ['E_INTERNAL_SERVER_ERROR', 502]]) {
    const { call } = setup({ EMAIL: { async send() {
      throw Object.assign(new Error(to + request.action_url + secret), { code });
    } } });
    const response = await call();
    assert.equal(response.status, status);
    assert.deepEqual(await response.json(), { error: status === 429 ? 'limit_reached' : 'send_failed' });
  }
});
