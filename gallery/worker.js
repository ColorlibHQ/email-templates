// SPDX-License-Identifier: MIT
// Package the reviewed designs as data. Request handlers never accept message content.
(() => {
  'use strict';

  const worker = String.raw`import messages from './messages.json' with { type: 'json' };

const tag = '{{action_url}}';
const codeTag = '{{otp_code}}';
const tokenFormat = /^[a-f0-9]{64}$/i;
const encoder = new TextEncoder();

// Accept one plain ASCII mailbox, without a display name or a recipient list.
function mailbox(value) {
  if (typeof value !== 'string' || value.length > 254 || value.includes('..')) return false;
  const [local, domain, extra] = value.split('@');
  return extra === undefined && local.length <= 64 && !!domain &&
    /^[a-z0-9_+%-]+(?:\.[a-z0-9_+%-]+)*$/i.test(local) &&
    /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/i.test(domain);
}

function approvedLink(value, origin) {
  if (typeof value !== 'string' || !/^https:\/\//i.test(value) || /[\s\\\x00-\x1f]/.test(value)) return false;
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && url.origin === origin && !url.username && !url.password;
  } catch {
    return false;
  }
}

function escapeHTML(value) {
  return value.replaceAll('&', '&amp;').replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
}

async function payload(request) {
  // Bound memory even for a request without a Content-Length header.
  const bytes = new Uint8Array(8192);
  let length = 0;
  for await (const chunk of request.body) {
    if (chunk.length > bytes.length - length) return null;
    bytes.set(chunk, length);
    length += chunk.length;
  }
  return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes.subarray(0, length)));
}

function reply(status, result) {
  return Response.json(result, { status, headers: { 'Cache-Control': 'no-store' } });
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname !== '/send' || url.search) return reply(404, { error: 'not_found' });
    if (request.method !== 'POST') return reply(405, { error: 'post_required' });

    if (typeof env.SEND_SECRET !== 'string' || !tokenFormat.test(env.SEND_SECRET) ||
        !mailbox(env.FROM_EMAIL) || !env.EMAIL?.send) {
      return reply(503, { error: 'not_configured' });
    }
    const token = request.headers.get('Authorization')?.match(/^Bearer ([a-f0-9]{64})$/i)?.[1];
    if (!token || !crypto.subtle.timingSafeEqual(encoder.encode(token), encoder.encode(env.SEND_SECRET))) {
      return reply(401, { error: 'unauthorized' });
    }

    if (request.headers.get('Content-Type')?.split(';')[0].trim().toLowerCase() !== 'application/json') {
      return reply(415, { error: 'json_required' });
    }
    const body = await payload(request).catch(() => null);
    if (!body || typeof body.key !== 'string' || !Object.hasOwn(messages, body.key) ||
        !mailbox(body.to) || Object.keys(body).some(k => !['key', 'to', 'action_url', 'otp_code'].includes(k))) {
      return reply(400, { error: 'invalid_message' });
    }
    const { subject, html, text, attachments } = messages[body.key];
    const needsCode = body.key === 'template-34';
    if (needsCode ? typeof body.otp_code !== 'string' || !/^[0-9]{6}$/.test(body.otp_code) : Object.hasOwn(body, 'otp_code')) {
      return reply(400, { error: 'invalid_otp_code' });
    }
    const needsLink = html.includes(tag) || text.includes(tag);
    if (needsLink && !env.ACTION_ORIGIN) return reply(503, { error: 'not_configured' });
    if (needsLink ? !approvedLink(body.action_url, env.ACTION_ORIGIN) : Object.hasOwn(body, 'action_url')) {
      return reply(400, { error: 'invalid_action_url' });
    }

    try {
      const { messageId } = await env.EMAIL.send({
        from: env.FROM_EMAIL,
        to: body.to,
        subject,
        html: needsCode ? html.replace(codeTag, body.otp_code) : html.replaceAll(tag, () => escapeHTML(body.action_url)),
        text: needsCode ? text.replace(codeTag, body.otp_code) : text.replaceAll(tag, () => body.action_url),
        attachments: attachments.map(file => ({
          filename: file.filename,
          type: file.contentType,
          disposition: 'inline',
          contentId: file.cid,
          content: Uint8Array.from(atob(file.content), c => c.charCodeAt(0)),
        })),
      });
      return reply(202, { messageId });
    } catch (error) {
      // Never echo the provider message, which might contain sensitive values.
      if (['E_RATE_LIMIT_EXCEEDED', 'E_DAILY_LIMIT_EXCEEDED'].includes(error?.code)) {
        return reply(429, { error: 'limit_reached' });
      }
      return reply(502, { error: 'send_failed' });
    }
  },
};
`;

  const configuration = {
    $schema: 'node_modules/wrangler/config-schema.json',
    name: 'colorlib-transactional-email',
    main: 'worker.js',
    compatibility_date: '2026-09-01',
    send_email: [{ name: 'EMAIL' }],
    vars: { FROM_EMAIL: '', ACTION_ORIGIN: '' },
  };
  const manifest = {
    name: configuration.name,
    private: true,
    type: 'module',
    scripts: { dev: 'wrangler dev', deploy: 'wrangler deploy' },
    devDependencies: { wrangler: '^4.171.1' },
  };
  const json = value => JSON.stringify(value, null, 2) + '\n';

  function readme(templates) {
    const keys = Object.keys(templates);
    const needsLink = key => templates[key].html.includes('{{action_url}}') || templates[key].text.includes('{{action_url}}');
    const example = { key: keys[0], to: 'tester@example.com' };
    if (keys[0] === 'template-34') example.otp_code = '012345';
    if (needsLink(keys[0])) example.action_url = 'https://app.example.com/confirm?token=demo-only';
    return [
      '# Transactional email Worker',
      'This Worker sends one of the messages in `messages.json` to one recipient per request through the Cloudflare Email Sending binding. Review every subject, address, link, image and sample detail before deployment. All content is fixed except the recipient and the field listed below.',
      keys.map(key => '- `' + key + '` ' + (key === 'template-34'
        ? 'requires `otp_code` as a six-digit string. Generate, expire and verify codes on your server. Match the expiry text to your settings. Never log codes or use the example in production.'
        : needsLink(key) ? 'requires `action_url`' : 'takes no action URL')).join('\n'),
      '## Try it locally',
      '1. Use a current Node.js LTS and run `npm install`. In `wrangler.jsonc` set `FROM_EMAIL` to `sender@example.com` and `ACTION_ORIGIN` to `https://app.example.com` for this simulation.',
      '2. Generate a local secret with `openssl rand -hex 32`. Save it as `SEND_SECRET=your-64-hex-characters` in `.dev.vars`. Keep that file private.',
      '3. Run `npm run dev`. Keep the default local binding. [Wrangler simulates delivery](https://developers.cloudflare.com/email-service/observability/local-development/sending/) and can log or save messages locally. Use fake data only. Remote bindings send real email.',
      '4. In a separate terminal, set `SEND_SECRET` to your local value, then run the following against the local server.',
      [
        '```sh',
        'curl http://127.0.0.1:8787/send \\',
        '  -H "Authorization: Bearer $SEND_SECRET" \\',
        '  -H "Content-Type: application/json" \\',
        "  --data '" + JSON.stringify(example) + "'",
        '```',
      ].join('\n'),
      '## Deploy to your own Cloudflare account',
      '1. [Enable Email Sending](https://developers.cloudflare.com/email-service/get-started/send-emails/) for your domain. Workers Free supports verified destination addresses only. Sending to other users requires Workers Paid and an onboarded domain. Check [limits](https://developers.cloudflare.com/email-service/platform/limits/).',
      '2. Choose a unique Worker name in `wrangler.jsonc`. Set `FROM_EMAIL` to your mailbox on that domain. For messages with links set `ACTION_ORIGIN` to the exact HTTPS origin of your trusted authentication service, with no trailing slash, path or wildcard. Only allow an origin you control. Avoid open redirects.',
      '3. Run `npx wrangler login` and `npm run deploy`. The endpoint refuses requests until configured. Generate a new production secret with `openssl rand -hex 32`, store it in your backend’s secret manager, then run `npx wrangler secret put SEND_SECRET` and paste it at the prompt. Never put the secret in a browser, repository, URL or request body.',
      '4. Call `POST /send` over HTTPS from your trusted backend with the same headers and JSON as above. Choose the recipient from an authorized application event. Generate secure, expiring, single-use action URLs on the server. Keep tokens out of logs. This Worker does not create or verify login tokens.',
      'Use one plain ASCII mailbox. Request bodies are limited to 8 KiB. Add rate limits and deduplicate events in your application. A 202 response indicates acceptance, not delivery. Check the message ID in Cloudflare before retrying uncertain requests. Start with an inbox you control.',
      '[Workers email API](https://developers.cloudflare.com/email-service/api/send-emails/workers-api/) · [Worker secrets](https://developers.cloudflare.com/workers/configuration/secrets/)',
      '',
    ].join('\n\n');
  }

  function files(messages, license) {
    const templates = {};
    if (!Array.isArray(messages) || !messages.length) throw new Error('Choose a transactional message.');
    for (const { key, subject, html, text, attachments = [] } of messages) {
      if (!/^(confirmation|magic-link|recovery|template-(10|11|21|22|23|29|30|31|34|35|39|40|41|44|45|48))$/.test(key) ||
          Object.hasOwn(templates, key)) throw new Error('Invalid or duplicate transactional message.');
      if (!subject.trim() || subject.length > 998 || /[\r\n]/.test(subject) || !html.trim() || !text.trim()) {
        throw new Error('Check the subject, HTML and plain text before exporting.');
      }
      if (!Array.isArray(attachments) || attachments.length > 32) throw new Error('Too many inline images.');
      if (key === 'template-34') {
        if (!EmailCore.validOTP({ subject, html, text })) throw new Error(EmailCore.otpError);
        if (html.includes('{{action_url}}') || text.includes('{{action_url}}')) throw new Error('Verification codes do not take action URLs.');
      }
      templates[key] = { subject, html, text, attachments };
    }
    return {
      'worker.js': worker,
      'messages.json': json(templates),
      'wrangler.jsonc': json(configuration),
      'package.json': json(manifest),
      'README.md': readme(templates),
      'LICENSE-MIT': license,
      '.gitignore': 'node_modules/\n.wrangler/\n.dev.vars*\n.env*\n',
    };
  }

  globalThis.WorkerExport = { files };
})();
