// The gallery supplies the same MJML source and compiled HTML to preview and export.
(() => {
  'use strict';

  const defaults = [
    {
      key: 'confirmation',
      name: 'Confirm email',
      subject: 'Confirm your [brand] account',
      preheader: 'One quick step to finish setting up your account.',
      headline: 'Confirm your email',
      body: 'Welcome to [brand]. Please confirm this email address to finish setting up your account.',
      button: 'Confirm email',
      note: 'If you didn’t create a [brand] account, you can ignore this email.',
    },
    {
      key: 'magic-link',
      name: 'Magic link',
      subject: 'Your [brand] sign-in link',
      preheader: 'Use this private link to access your account.',
      headline: 'Sign in to [brand]',
      body: 'You asked for a sign-in link. Use the button below to open your account without a password.',
      button: 'Sign in',
      note: 'If you didn’t request this link, you can ignore this message. Never forward a sign-in link.',
    },
    {
      key: 'recovery',
      name: 'Reset password',
      subject: 'Reset your [brand] password',
      preheader: 'Choose a new password for your account.',
      headline: 'Reset your password',
      body: 'We received a request to change your [brand] password. Use the button below to choose a new one.',
      button: 'Reset password',
      note: 'If you didn’t request a reset, you can ignore this message. Your password will stay the same.',
    },
  ];

  const providers = {
    supabase: {
      tag: '{{ .ConfirmationURL }}',
      guide: 'Paste the subject and HTML into the matching Auth templates. New Free projects must switch from the built-in email service or upgrade first.',
      doc: 'https://supabase.com/docs/guides/auth/auth-email-templates',
      setup: [
        'In a staging project, open Auth → Email Templates. Match confirmation to Confirm signup, magic-link to Magic link, and recovery to Reset password.',
        'Paste each subject from subjects.json and the matching HTML. Keep {{ .ConfirmationURL }} in place. Supabase supplies the link. The text files are for reference.',
        'Free projects created on or after June 3, 2026 cannot edit templates with the built-in email service. Set up custom SMTP, enable the Send Email hook, or upgrade.',
      ].join('\n\n'),
    },
    cloudflare: {
      tag: '{{action_url}}',
      guide: 'Download a Worker for all three emails. Your app supplies a trusted action URL for each request.',
      doc: 'https://developers.cloudflare.com/email-service/get-started/send-emails/',
    },
    postmark: {
      tag: '{{action_url}}',
      guide: 'Create three standalone templates on a staging server. Supply the action URL from your app for each message.',
      doc: 'https://postmarkapp.com/developer/api/templates-api',
      setup: [
        'On a staging server, create a standard Postmark template without a layout for each message. Paste the subject from subjects.json and the matching HTML and text bodies.',
        'Validate each template with sample-model.json as the test model. The sample URL is intentionally invalid. Your app must supply a trusted, single-use HTTPS action_url for each request.',
      ].join('\n\n'),
    },
  };

  const fields = ['subject', 'preheader', 'headline', 'body', 'button', 'note'];

  function render(message, settings, blueprint) {
    const { destination, accent, headings } = settings;
    if (!/^#[a-f0-9]{6}$/i.test(accent)) throw new Error('Invalid accent');
    if (!Object.hasOwn(providers, destination)) throw new Error('Unknown provider');
    const v = {
      brand: settings.brand.trim(),
      link: providers[destination].tag,
      headingfont: headings === 'serif' ? 'Georgia, Times New Roman, serif' : 'Arial, Helvetica, sans-serif',
    };
    for (const field of fields) {
      v[field] = message[field].trim().replace(/\r\n?/g, '\n').replaceAll('[brand]', () => v.brand);
    }

    // Both color markers must be valid MJML. Substitute once so an accent equal
    // to the foreground marker (or placeholder-like text) stays intact.
    const foreground = EmailCore.ink(accent);
    function fill(source) {
      return source.replace(/#3153cf|#fefefe|ZZ([A-Z]+)ZZ/g, (token, key) => {
        if (token === '#3153cf') return accent;
        if (token === '#fefefe') return foreground;
        return EmailCore.escape(v[key.toLowerCase()]).replaceAll('\n', '<br/>');
      });
    }

    return {
      key: message.key,
      subject: v.subject,
      preheader: v.preheader,
      html: fill(blueprint.html),
      mjml: fill(blueprint.mjml),
      text: [
        v.brand, v.headline, v.body, v.button + ' — ' + v.link, v.note,
        v.brand + ' · Account security\nPlease keep this link private.',
      ].join('\n\n'),
    };
  }

  function files(messages, settings, blueprint) {
    const { destination, brand, accent, headings } = settings;
    if (destination === 'cloudflare') {
      return WorkerExport.files(messages.map((_, i) => EmailDelivery.prepare(blueprint, settings, i, true)), EmailPacks.common.license);
    }
    const provider = providers[destination];
    const output = {};
    const subjects = {};
    for (const message of messages) {
      const { key, html, mjml, text, subject } = render(message, settings, blueprint);
      if (!defaults.some(item => item.key === key)) throw new Error('Unknown account email');
      output[key + '.html'] = html;
      output[key + '.mjml'] = mjml;
      output[key + '.txt'] = text;
      subjects[key] = subject;
    }
    output['subjects.json'] = JSON.stringify(subjects, null, 2);
    output['settings.json'] = JSON.stringify({
      version: 1, destination, brand: brand.trim(), accent, headings, messages,
    }, null, 2);
    if (destination === 'postmark') {
      output['sample-model.json'] = JSON.stringify({ action_url: 'https://example.invalid/test-only' }, null, 2);
    }
    output['README.txt'] = [
      'Colorlib account access kit • ' + (destination === 'postmark' ? 'Postmark Templates' : 'Supabase Auth'),
      provider.setup,
      provider.doc,
      'The HTML is compiled from the included MJML. settings.json records the design and message inputs. Your provider fills in the action link when sending.',
      'Use staging accounts and test recipients first. Verify the subject, button, redirect destination and final screen for each flow. Disable link tracking on authentication mail. If scanners consume single-use links, consider a code-based flow.',
      'A browser preview cannot verify delivery or rendering in an inbox. Test your finished templates with the provider before going live.',
    ].join('\n\n');
    return output;
  }

  globalThis.AccountKit = { defaults, providers, render, files };
})();
