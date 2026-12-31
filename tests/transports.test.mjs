import assert from 'node:assert/strict';
import test from 'node:test';
import nodemailer from 'nodemailer';
import { createTransports } from '../scripts/transports.mjs';
import '../gallery/catalog.js';
import '../gallery/core.js';
import '../gallery/delivery.js';

// No real accounts or network. Even the MIME integration test writes to memory.
const env = {
  SMTP_HOST: 'smtp.example.test', SMTP_USER: 'private-login', SMTP_PASS: 'private-password',
  SMTP_FROM: 'from@example.test', SMTP_TO: 'test+one@example.test',
  CLOUDFLARE_ACCOUNT_ID: 'a'.repeat(32), CLOUDFLARE_API_TOKEN: 'private-token',
  CLOUDFLARE_FROM: 'sender@example.test', CLOUDFLARE_TO: 'recipient@example.test',
};
const message = {
  key: 'confirmation', subject: '[Test] Hello', html: '<img src="cid:logo@example.test">', text: 'Hello',
  attachments: [{ filename: 'logo.png', contentType: 'image/png', content: 'AAEC/w==', cid: 'logo@example.test' }],
  // These must never change the real envelope.
  to: 'extra@example.test', cc: 'extra@example.test', bcc: 'extra@example.test',
  from: 'extra@example.test', envelope: { to: 'extra@example.test' }, headers: { Bcc: 'extra@example.test' },
};

test('templates, presets and repeated blocks preserve HTML, text and inline assets in each supported test transport', async () => {
  const captured = [];
  const transports = createTransports(env, {
    createTransport() {
      return { async sendMail(mail) {
        captured.push(mail);
        return { accepted: [mail.to] };
      } };
    },
    async fetch(url, { body }) {
      captured.push(JSON.parse(body));
      return Response.json({ success: true, result: { queued: [env.CLOUDFLARE_TO] } });
    },
  });
  for (const { id } of EmailCatalog) {
    await import('../gallery/packs/' + id + '.js');
    const pack = EmailPacks[id], draft = EmailCore.draft(pack);
    const variants = pack.presets ? pack.presets.options.map((_, i) => EmailCore.withPreset(pack, draft, i)) : [draft];
    const section = pack.sections.findIndex((_, n) => EmailCore.repeatable(pack, n));
    variants.push(EmailCore.duplicate(pack, draft, section));
    for (const state of variants) {
      const email = EmailDelivery.prepare(pack, state);
      for (const provider of ['mailpit', 'smtp', 'cloudflare']) {
        if (provider === 'cloudflare' && !EmailDelivery.transactional(id)) continue;
        await transports[provider].send(email);
        const { html, text, attachments } = captured.pop();
        assert.equal(html, email.html);
        assert.equal(text, email.text);
        assert.doesNotMatch(html + text, /otp_code|action_url/);
        if (id === 34) assert.ok(html.includes(EmailCore.sampleCode) && text.includes(EmailCore.sampleCode));
        assert.equal(attachments.length, Object.keys(pack.assets).length);
        for (const file of attachments) {
          const cloudflare = provider === 'cloudflare';
          assert.ok(html.includes('cid:' + (cloudflare ? file.content_id : file.cid)));
          assert.equal(cloudflare ? file.content : file.content.toString('base64'), pack.assets['images/' + file.filename]);
        }
      }
    }
  }
});

test('defaults to loopback Mailpit with both external transports disabled', async () => {
  const { mailpit, smtp, cloudflare } = createTransports({});
  assert.equal(mailpit.ready, true);
  assert.equal(mailpit.from, 'preview@example.test');
  assert.equal(mailpit.to, 'inbox@example.test');
  for (const transport of [smtp, cloudflare]) {
    assert.equal(transport.ready, false);
    await assert.rejects(transport.send(message), { message: transport.hint });
  }
});

test('exposes only fixed addresses and safe configuration hints', () => {
  const transports = createTransports(env);
  for (const transport of Object.values(transports)) {
    assert.equal(transport.ready, true);
    assert.deepEqual(Object.keys(JSON.parse(JSON.stringify(transport))).sort(), ['from', 'hint', 'ready', 'to']);
  }
  assert.doesNotMatch(JSON.stringify(transports), /private-|smtp\.example|a{32}/);
  for (const bad of ['one@test.org,other@test.org', 'name <one@test.org>', 'a@x.org\nBcc: other@y.org', 'bad']) {
    const invalid = createTransports({ ...env, SMTP_FROM: bad, CLOUDFLARE_TO: bad, MAILPIT_TO: bad });
    assert.ok(Object.values(invalid).every(transport => !transport.ready));
    assert.equal(invalid.smtp.from, '');
  }
  assert.equal(createTransports({ ...env, SMTP_PORT: '70000' }).smtp.ready, false);
  assert.equal(createTransports({ ...env, SMTP_PASS: '' }).smtp.ready, false);
  assert.equal(createTransports({ ...env, CLOUDFLARE_ACCOUNT_ID: '../bad' }).cloudflare.ready, false);
});

test('Mailpit composes real multipart MIME with a single recipient and inline image', async () => {
  let mime;
  const { mailpit } = createTransports({ MAILPIT_TO: 'me@example.test' }, {
    createTransport(options) {
      assert.equal(options.host, '127.0.0.1');
      assert.equal(options.port, 1025);
      assert.equal(options.auth, undefined);
      const stream = nodemailer.createTransport({ streamTransport: true, buffer: true });
      return { async sendMail(mail) {
        const info = await stream.sendMail(mail);
        mime = info.message.toString();
        return { accepted: info.envelope.to };
      } };
    },
  });
  assert.match(await mailpit.send(message), /Mailpit/);
  assert.match(mime, /To: me@example\.test/);
  assert.match(mime, /Subject: \[Test\] Hello/);
  assert.match(mime, /multipart\/alternative/);
  assert.match(mime, /text\/plain/);
  assert.match(mime, /text\/html/);
  assert.match(mime, /Content-ID: <logo@example\.test>/i);
  assert.match(mime, /Content-Disposition: inline/i);
  assert.match(mime, /AAEC\/w==/);
  assert.doesNotMatch(mime, /extra@example/);
});

test('SMTP enforces implicit TLS on 465 and STARTTLS on other ports', async () => {
  for (const port of [undefined, '465', '2525']) {
    let options, mail;
    const { smtp } = createTransports({ ...env, SMTP_PORT: port }, {
      createTransport(config) {
        options = config;
        return { async sendMail(data) { mail = data; return { accepted: [data.to] }; } };
      },
    });
    assert.match(await smtp.send(message), /accepted/);
    assert.equal(options.port, Number(port || 587));
    assert.equal(options.secure, port === '465');
    assert.equal(options.requireTLS, port !== '465');
    assert.equal(options.tls.rejectUnauthorized, true);
    assert.equal(options.disableFileAccess, true);
    assert.equal(options.disableUrlAccess, true);
    assert.equal(options.maxRecipients, 1);
    assert.equal(mail.from, env.SMTP_FROM);
    assert.equal(mail.to, env.SMTP_TO);
    assert.doesNotMatch(JSON.stringify(mail), /extra@example/);
  }
});

test('Cloudflare uses the REST inline image fields and reports queued vs delivered', async () => {
  for (const status of ['queued', 'delivered']) {
    let endpoint, request;
    const { cloudflare } = createTransports(env, {
      async fetch(url, init) {
        endpoint = url;
        request = init;
        return Response.json({ success: true, result: { [status]: [env.CLOUDFLARE_TO] } });
      },
    });
    const result = await cloudflare.send(message);
    assert.match(result, status === 'queued' ? /queued/ : /receiving server/);
    assert.equal(endpoint, 'https://api.cloudflare.com/client/v4/accounts/' + env.CLOUDFLARE_ACCOUNT_ID + '/email/sending/send');
    assert.equal(request.method, 'POST');
    assert.equal(request.redirect, 'error');
    assert.equal(request.headers.Authorization, 'Bearer ' + env.CLOUDFLARE_API_TOKEN);
    assert.deepEqual(JSON.parse(request.body), {
      from: env.CLOUDFLARE_FROM, to: env.CLOUDFLARE_TO, subject: message.subject,
      text: message.text, html: message.html,
      attachments: [{
        filename: 'logo.png', content: 'AAEC/w==', type: 'image/png',
        disposition: 'inline', content_id: 'logo@example.test',
      }],
    });
  }
});

test('errors and bounces fail closed without leaking provider responses', async () => {
  const fail = () => { throw new Error('private-provider-error'); };
  const safe = error => error instanceof Error && !error.message.includes('private-') && !error.cause;
  for (const sendMail of [fail, () => ({ accepted: [], rejected: ['private-reply'] })]) {
    const { mailpit, smtp } = createTransports(env, { createTransport: () => ({ sendMail }) });
    await assert.rejects(mailpit.send(message), safe);
    await assert.rejects(smtp.send(message), safe);
  }
  for (const fetch of [
    fail, () => new Response('private-reply', { status: 401 }),
    () => new Response('private-reply', { status: 429 }),
    () => new Response('private-malformed-json'),
    () => Response.json({ success: false, errors: [{ message: 'private-error' }] }),
    () => Response.json({ success: true, result: { suppressed_recipients: ['private-block'] } }),
    () => Response.json({ success: true, result: { permanent_bounces: ['private-bounce'] } }),
    () => Response.json({ success: true, result: { delivered: ['private-wrong-address'] } }),
    () => Response.json({ success: true, result: {} }),
  ]) {
    await assert.rejects(createTransports(env, { fetch }).cloudflare.send(message), safe);
  }
});
