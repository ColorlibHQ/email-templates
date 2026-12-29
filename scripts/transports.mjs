import nodemailer from 'nodemailer';

// Only one plain mailbox per field. Never pass address lists, display names or
// malformed configuration through to the browser or a provider's address parser.
function mailbox(value = '') {
  if (typeof value !== 'string' || value.length > 254) return '';
  const parts = value.split('@');
  if (parts.length !== 2 || parts[0].length > 64) return '';
  const atoms = parts[0].split('.');
  const domain = parts[1].split('.');
  if (!atoms.every(part => /^[a-z0-9_%+'-]+$/i.test(part))) return '';
  if (domain.length < 2 || !domain.every(part => /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/i.test(part))) return '';
  return value;
}

function confirmed(recipients, to) {
  return Array.isArray(recipients) && recipients.length === 1 &&
    typeof recipients[0] === 'string' && recipients[0].toLowerCase() === to.toLowerCase();
}

function transport(from, to, configured, description, setup, deliver) {
  const ready = Boolean(from && to && configured);
  const hint = ready ? description : setup;
  return {
    from, to, ready, hint,
    async send(message) {
      if (!ready) throw new Error(hint);
      // Do not forward arbitrary fields such as cc, bcc, headers or envelope.
      const { subject, html, text, attachments = [] } = message;
      return deliver({ from, to, subject, html, text, attachments });
    },
  };
}

function smtpSender(createTransport, options, local = false) {
  return async ({ attachments, ...message }) => {
    try {
      const client = createTransport({
        ...options,
        maxRecipients: 1,
        disableFileAccess: true,
        disableUrlAccess: true,
        connectionTimeout: 10000,
        greetingTimeout: 10000,
        socketTimeout: 20000,
      });
      const result = await client.sendMail({
        ...message,
        attachments: attachments.map(({ filename, contentType, content, cid }) => ({
          filename, contentType, cid, content: Buffer.from(content, 'base64'), contentDisposition: 'inline',
        })),
      });
      if (!confirmed(result.accepted, message.to) || result.rejected?.length) throw new Error();
    } catch {
      // SMTP errors can contain account names, server replies and message data.
      throw new Error(local
        ? 'Mailpit did not accept the test. Check that it is running on 127.0.0.1:1025.'
        : 'SMTP delivery was not confirmed. Check the server, TLS settings, credentials and test addresses.');
    }
    return local ? 'Mailpit accepted the test. Open the local inbox to review it.'
      : 'The SMTP server accepted the test for delivery.';
  };
}

function cloudflareSender(fetch, account, token) {
  return async ({ attachments, ...message }) => {
    let response, body;
    try {
      response = await fetch('https://api.cloudflare.com/client/v4/accounts/' + account + '/email/sending/send', {
        method: 'POST',
        redirect: 'error',
        signal: AbortSignal.timeout(20000),
        headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          ...message,
          attachments: attachments.map(({ filename, contentType, content, cid }) => ({
            filename, content, type: contentType, disposition: 'inline', content_id: cid,
          })),
        }),
      });
      if (response.ok) body = await response.json();
      else await response.body?.cancel();
    } catch {
      throw new Error('Cloudflare did not confirm delivery. Check the activity log before retrying.');
    }
    if (response.status === 401 || response.status === 403) {
      throw new Error('Cloudflare denied access. Check the account ID and Email Sending permission.');
    }
    if (response.status === 429) throw new Error('Cloudflare reached a sending limit. Try again later.');
    if (!response.ok || body?.success !== true) {
      throw new Error('Cloudflare rejected the test. Check the sending domain, recipient and message size.');
    }
    const result = body.result;
    if (result?.suppressed_recipients?.length) throw new Error('Cloudflare suppressed the test. Review the recipient in the dashboard.');
    if (result?.permanent_bounces?.length) throw new Error('The test bounced. Check the configured recipient.');
    if (confirmed(result?.delivered, message.to)) return 'Cloudflare reported delivery to the receiving server.';
    if (confirmed(result?.queued, message.to)) return 'Cloudflare queued the test for delivery.';
    throw new Error('Cloudflare did not confirm delivery. Check the activity log before retrying.');
  };
}

export function createTransports(env = process.env, {
  createTransport = nodemailer.createTransport, fetch = globalThis.fetch,
} = {}) {
  const host = env.SMTP_HOST;
  const port = Number(env.SMTP_PORT || 587);
  const auth = { user: env.SMTP_USER, pass: env.SMTP_PASS };
  const account = env.CLOUDFLARE_ACCOUNT_ID;
  const token = env.CLOUDFLARE_API_TOKEN;
  return {
    mailpit: transport(
      mailbox(env.MAILPIT_FROM || 'preview@example.test'), mailbox(env.MAILPIT_TO || 'inbox@example.test'),
      true, 'Local capture on 127.0.0.1:1025.', 'Use one email address each for MAILPIT_FROM and MAILPIT_TO.',
      smtpSender(createTransport, { host: '127.0.0.1', port: 1025, secure: false, ignoreTLS: true }, true),
    ),
    smtp: transport(
      mailbox(env.SMTP_FROM), mailbox(env.SMTP_TO),
      host && !/[\s/@]/.test(host) && Number.isInteger(port) && port > 0 && port <= 65535 && auth.user && auth.pass,
      'One test via encrypted SMTP.', 'Set SMTP_HOST, SMTP_USER, SMTP_PASS, SMTP_FROM and SMTP_TO. SMTP_PORT defaults to 587.',
      smtpSender(createTransport, {
        host, port, auth, secure: port === 465, requireTLS: port !== 465,
        tls: { rejectUnauthorized: true, minVersion: 'TLSv1.2' },
      }),
    ),
    cloudflare: transport(
      mailbox(env.CLOUDFLARE_FROM), mailbox(env.CLOUDFLARE_TO),
      /^[a-f0-9]{32}$/i.test(account) && token && !/\s/.test(token),
      'One test via Cloudflare Email Sending.',
      'Set CLOUDFLARE_ACCOUNT_ID, CLOUDFLARE_API_TOKEN, CLOUDFLARE_FROM and CLOUDFLARE_TO.',
      cloudflareSender(fetch, account, token),
    ),
  };
}
