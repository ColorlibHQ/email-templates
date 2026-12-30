import assert from 'node:assert/strict';
import { timingSafeEqual } from 'node:crypto';
import { after, test } from 'node:test';
import '../gallery/catalog.js';
import '../gallery/core.js';
import '../gallery/delivery.js';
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
async function loadWorker(bundle) {
  const code = bundle['worker.js'].replace('./messages.json', uri('application/json', bundle['messages.json']));
  return (await import(uri('text/javascript', code))).default;
}
const worker = await loadWorker(files);
if (!crypto.subtle.timingSafeEqual) {
  crypto.subtle.timingSafeEqual = timingSafeEqual;
  after(() => { delete crypto.subtle.timingSafeEqual; });
}

const secret = 'a4'.repeat(32);
const to = 'demo+orders@example.com';
const request = { key: auth.key, to, action_url: 'https://auth.example.com/confirm?a=123&token=$&' };
function setup(overrides = {}, handler = worker) {
  const sent = [];
  const env = {
    SEND_SECRET: secret, FROM_EMAIL: 'team@example.com', ACTION_ORIGIN: 'https://auth.example.com',
    EMAIL: { async send(data) { sent.push(data); return { messageId: 'message-1' }; } },
    ...overrides,
  };
  function call(body = request, { method = 'POST', path = '/send', headers = {} } = {}) {
    return handler.fetch(new Request('https://worker.example.com' + path, {
      method,
      headers: { Authorization: 'Bearer ' + secret, 'Content-Type': 'application/json; charset=utf-8', ...headers },
      body: method === 'GET' ? undefined : typeof body === 'string' ? body : JSON.stringify(body),
    }), env);
  }
  return { sent, call };
}

test('Worker exports round-trip every transactional design and reject every marketing key', async () => {
  for (const { id } of EmailCatalog) {
    const key = 'template-' + id;
    if (!EmailDelivery.transactional(id)) {
      assert.throws(() => WorkerExport.files([{ ...receipt, key }], ''), /transactional/, key);
      continue;
    }
    await import('../gallery/packs/' + id + '.js');
    const pack = EmailPacks[id];
    const message = EmailDelivery.prepare(pack, EmailCore.draft(pack), 0, true);
    const bundle = WorkerExport.files([message], 'MIT license');
    const { call, sent } = setup({}, await loadWorker(bundle));
    const body = id === 34 ? { key, to, otp_code: '013759' } : { ...request, key };
    if (id === 34) {
      for (const otp_code of [undefined, null, 123456, '12345', '1234567', '12345a', '１２３４５６', ['123456']]) {
        assert.equal((await call({ ...body, otp_code })).status, 400);
      }
      assert.equal((await call({ ...body, action_url: request.action_url })).status, 400);
      assert.equal(sent.length, 0);
      assert.ok(bundle['README.md'].includes('otp_code'));
      assert.throws(() => WorkerExport.files([{ ...message, text: '123456' }], ''), /verification code/);
    }
    assert.equal((await call(body)).status, 202, key);
    assert.equal(sent.length, 1);
    assert.equal(sent[0].subject, message.subject);
    const substitute = part => part.replace('{{otp_code}}', body.otp_code);
    assert.equal(sent[0].html, substitute(message.html.replaceAll('{{action_url}}', () => request.action_url.replaceAll('&', '&amp;'))));
    assert.equal(sent[0].text, substitute(message.text.replaceAll('{{action_url}}', () => request.action_url)));
    assert.deepEqual(sent[0].attachments.map(a => [a.contentId, Buffer.from(a.content).toString('base64')]),
      message.attachments.map(a => [a.cid, a.content]));
  }
});

test('Meeting, ticket, interview and receipt links stay private to each Worker request', async () => {
  for (const [id, label] of [[41, 'Starting soon'], [44, 'View my ticket'], [45, 'Portfolio review'], [48, 'View receipt']]) {
    await import('../gallery/packs/' + id + '.js');
    const pack = EmailPacks[id], draft = EmailCore.draft(pack);
    const state = pack.presets ? EmailCore.withPreset(pack, draft, 1) : draft;
    if (id === 48) state.hidden.push(pack.sections.indexOf('Payment details'));
    const message = EmailDelivery.prepare(pack, state, 0, true);
    const { call, sent } = setup({}, await loadWorker(WorkerExport.files([message], 'MIT')));
    const urls = ['https://auth.example.com/first', 'https://auth.example.com/second'];
    for (const [i, url] of urls.entries()) {
      const recipient = 'guest' + i + '@example.test';
      assert.equal((await call({ key: message.key, to: recipient, action_url: url })).status, 202);
      assert.equal(sent[i].to, recipient);
      for (const body of [sent[i].html, sent[i].text]) {
        assert.ok(body.includes(url) && !body.includes(urls[1 - i]));
        assert.ok(body.includes(label));
        if (id === 48) assert.doesNotMatch(body, /Willow Press|585\.00|3816|2084/);
      }
    }
  }
});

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
    { otp_code: '123456' }, { action_url: undefined }, { action_url: 'http://auth.example.com' },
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
