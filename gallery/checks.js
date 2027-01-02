// Compare the visible draft with the same renderers used by the companion.
// Reports contain field references, never credentials, attachments or API calls.
(() => {
  'use strict';
  const { transactional, prepare } = EmailDelivery;
  const { validURL } = EmailCore;
  const { bindings, providerContent, unsubscribe } = EmailPlatformContent;
  const warningBytes = 85000;
  const size = value => new TextEncoder().encode(value).length;
  const platforms = { plunk: 'Plunk', listmonk: 'listmonk', mautic: 'Mautic' };
  const tests = { mailpit: 'Mailpit test', smtp: 'SMTP test', cloudflare: 'Cloudflare test' };
  const sample = /Duden|lorem ipsum|consonantia|blind texts|strata\.app\/reset|@example\.(com|org|net)|203 Fake St|548 Market St|123 Main Street/i;

  function destinations(pack) {
    const kit = pack.id == null;
    const tx = transactional(pack.id ?? 'account');
    return {
      ...(!kit && { source: 'HTML / source ZIP' }),
      ...((kit || pack.otpSection != null) && { supabase: 'Supabase Auth', postmark: 'Postmark' }),
      ...platforms,
      ...(tx && { worker: 'Cloudflare Worker' }),
      mailpit: tests.mailpit, smtp: tests.smtp, ...(tx && { cloudflare: tests.cloudflare }),
    };
  }

  function accountTarget(state) {
    return state.destination === 'cloudflare' ? 'worker' : state.destination;
  }

  const invalidSubject = s => !s.trim() || /[\u0000-\u001f\u007f]/.test(s) || s.length > 998;
  function accountErrors(state, only) {
    const errors = [];
    if (!state.brand.trim() || /[{}]/.test(state.brand)) errors.push({ field: 'brand', title: 'Enter a brand name without braces.' });
    state.messages.forEach((row, i) => {
      if (only != null && only !== i) return;
      for (const key of ['subject', 'preheader', 'headline', 'body', 'button', 'note']) {
        const val = row[key];
        if (!val.trim() || /[{}]/.test(val) || (key === 'subject' && invalidSubject(val.replaceAll('[brand]', () => state.brand.trim())))) {
          errors.push({ field: key, message: i, title: row.name + ' · ' + key,
            detail: 'Complete this field and remove braces. Use a single-line subject under 999 characters.' });
        }
      }
    });
    return errors;
  }

  // Pair attributes by tag, since social icons can put href between src and alt.
  function imagesIn(layout) {
    const data = new Map();
    for (const part of layout.mjml) {
      for (const [tag] of part.matchAll(/(?:<a\b[^>]*>\s*)?<(?:img|mj-image|mj-social-element)\b[^>]*>/gi)) {
        const image = tag.match(/\bsrc="WB_FIELD_(\d+)_END"/);
        const alt = tag.match(/\balt="WB_FIELD_(\d+)_END"/);
        if (image && alt) data.set(+image[1], { alt: +alt[1], linked: /\bhref=/.test(tag) });
      }
    }
    return data;
  }

  function inspect(pack, state, { destination, operation = 'template', message = 0, output, design = [] } = {}) {
    const kit = pack.id == null;
    const target = destination ?? (kit ? accountTarget(state) : 'source');
    const platform = Object.hasOwn(platforms, target);
    const test = Object.hasOwn(tests, target);
    const worker = target === 'worker';
    const tx = transactional(pack.id ?? 'account');
    const layout = kit ? pack : EmailCore.expand(pack, state);
    output ??= kit ? AccountKit.render(state.messages[message], state, pack) : EmailCore.render(layout, state);
    const items = [];
    const add = (group, title, detail, props) => items.push({ group, title, detail, ...props });
    const error = (title, field, detail) => add('block', title, detail, { field });
    const active = output.active || [];
    const managed = platform || test || worker ? bindings(pack, state) : new Map();
    const images = output.images?.size || 0;
    // The local companion receives the entire project including hidden uploads.
    // Avoid serializing large data URLs for every keystroke.
    if (platform || test) {
      const uploads = Object.entries(state.uploads || {});
      const dataBytes = uploads.reduce((sum, [, file]) => sum + file.data.length, 0);
      if (dataBytes > EmailDelivery.maxBytes / 2) {
        const files = Object.fromEntries(uploads.map(([i, file]) => [i, { ...file, data: '' }]));
        const project = EmailDelivery.project(pack, { ...state, uploads: files }, message);
        const envelope = { provider: target, project, ...(platform ? { operation } : {}) };
        if (dataBytes + size(JSON.stringify(envelope)) > EmailDelivery.maxBytes)
          error('Draft exceeds 16 MiB.', null, 'Use smaller images. Hidden uploads also count toward this limit.');
      }
    }
    if (platform && operation === 'images') {
      try {
        const files = EmailPlatformContent.localImages(pack, state);
        if (!files.length) error('No local images to upload.');
        else add('review', files.length + ' local image' + (files.length === 1 ? '' : 's'),
          'Uploads will be public on ' + platforms[target] + '. This action uploads images only.');
      } catch (e) {
        error(e.message, e.field);
      }
      return { target, items, count: items.length, blocked: items.some(i => i.group === 'block'), imagesOnly: true };
    }
    let html = output.html;
    if (!Object.hasOwn(destinations(pack), target)) {
      error('Choose a supported destination.', null, 'Cloudflare delivery is for transactional email only.');
    } else {
      if (kit) {
        for (const issue of accountErrors(state, platform || test ? message : null)) items.push({ group: 'block', ...issue });
      } else {
        if (EmailCore.empty(pack, state)) error('Add a visible block.', null);
        if (!state.brand.trim()) add('edit', 'Enter a brand name.', '', { field: 'brand' });
        if (invalidSubject(output.subject)) {
          add(platform || test || worker ? 'block' : 'edit', output.subject.trim() ? 'Check the subject.' : 'Add a subject.',
            'Use one line under 999 characters.', { field: 0 });
        }
        if (!output.preheader.trim()) add('review', 'Add preview text.', 'Control the inbox snippet.', { field: 1 });
        if (pack.otpSection != null && !EmailCore.validOTP(output)) {
          const field = active.find(f => f.value.includes('{{'))?.index;
          error('Check the verification code.', field, EmailCore.otpError);
        }
      }
      // A local draft or ZIP is always independent of platform restrictions.
      if (!items.some(f => f.group === 'block')) {
        try {
          if (platform) html = providerContent(target, operation, pack, state, message).html;
          else if (worker || test) html = prepare(pack, state, message, worker).html;
          else if (kit) html = AccountKit.render(state.messages[message], { ...state, destination: target }, pack).html;
          else if (target === 'supabase') html = html.replace(EmailCore.otpTag, '{{ .Token }}');
        } catch (e) {
          error(e.message, e.field);
        }
      }
    }

    function token(kind, props, label) {
      const code = kind === 'otp_code';
      const name = label || (code ? 'Verification code' : 'Action link');
      if (test) add('handled', name, code ? 'Tests use a sample six-digit code.' : 'Tests use a non-working sample URL.', props);
      else if (target === 'supabase') add('handled', name, 'Supabase supplies ' + (code ? '{{ .Token }}' : '{{ .ConfirmationURL }}') + '.', props);
      else add('supply', name, code ? 'Supply otp_code as a six-digit string.' : 'Supply action_url from your app when sending.', props);
    }

    if (kit) token('action_url', { field: 'button', message });
    else {
      if (pack.otpSection != null) token('otp_code', { section: pack.otpSection });
      const { fallback } = EmailCore.actionFields(pack);
      const visible = new Map(active.map(f => [f.index, f]));
      const samples = new Set();
      const imageInfo = imagesIn(layout);
      for (const f of active) {
        const { type, index, section, value } = f;
        const props = { field: index, section };
        const next = visible.get(index + 1);
        if (state.marks?.[index] && EmailFormat.links(state.marks[index]).some(link =>
          !value.slice(link.start, link.end).trim())) {
          add('edit', 'Give the link a label.', 'Replace the blank linked text or remove its link.', props);
        }
        if (type === 'link') {
          const label = next?.section === section && ['copy', 'button', 'alt'].includes(next.type)
            ? next.value.trim().slice(0, 60) : '';
          const name = label || 'Link ' + (index + 1);
          const kind = managed.get(index);
          if (!validURL(value)) {
            if (!items.some(v => v.group === 'block' && v.field === index))
              add('edit', name, 'Invalid URL. The HTML uses #.', props);
          } else if (kind === 'action_url') token(kind, props, name);
          else if (platform && kind === 'unsubscribe') add('handled', name, platforms[target] + ' supplies ' + unsubscribe[target] + '.', props);
          else if (!value || value === '#') add('edit', name, 'Add a destination URL.', { ...props, missing: true });
          if (next?.section === section && ['button', 'copy'].includes(next.type) && !label) {
            add('edit', 'Give the link a label.', '', { field: next.index, section });
          }
        }
        if (type === 'image') {
          const changed = Boolean(state.uploads[index]) || value !== f.raw;
          if (!state.uploads[index] && value !== f.raw && !validURL(value, true) &&
              !items.some(v => v.group === 'block' && v.field === index)) {
            add('edit', 'Invalid image URL.', 'The source uses the original image.', props);
          }
          if (!f.background) {
            const info = imageInfo.get(index);
            const alt = visible.get(info?.alt);
            if (alt?.type === 'alt' && alt.section === section) {
              const linked = info.linked;
              const empty = !alt.value.trim();
              const decorative = empty && (Object.hasOwn(state.values, alt.index) || !alt.raw && !changed);
              if ((empty && (linked || !decorative)) || (changed && !empty && alt.value === EmailCore.unescape(alt.raw))) {
                add('review', empty ? 'Add image text.' : 'Check the image description.',
                  linked ? 'Describe the link destination.' : 'Describe this image or mark it decorative.',
                  { field: alt.index, section, decorative: !linked });
              }
            }
          }
        }
        if (['copy', 'link'].includes(type) && sample.test(value) && !samples.has(section) &&
            !(index === fallback && (platform || worker || test) && !Object.hasOwn(state.values, index))) {
          samples.add(section);
          add('review', 'Replace sample details.', value.trim().slice(0, 75), props);
        }
      }
      if (!tx && platform && ![...managed.values()].includes('unsubscribe')) {
        add('handled', 'Unsubscribe footer', 'Workbench adds ' + unsubscribe[target] + ' to this export.');
      } else if (!tx && !platform && !active.some(f => /unsubscribe/i.test(f.value)) &&
                 pack.fields.some(f => /unsubscribe/i.test(f.raw))) {
        add('review', 'Check the missing unsubscribe link.', 'Restore the footer or add a link before sending.');
      }
      for (const section of state.order) {
        if (state.hidden.includes(section)) continue;
        const type = EmailStyles.source(pack, state, section);
        if (!EmailCore.portable(type)) continue;
        for (const pair of EmailContrast.pairs(type, state.styles?.[section], state, pack)) {
          if (pair.ratio < pair.min) add('contrast', pair.label + ' contrast', ratioLabel(pair),
            { section, patch: pair.patch, pair: pair.label });
        }
      }
      for (const pair of design) {
        if (visible.get(pair.field)?.section !== pair.section) continue;
        const uncertain = pair.ratio == null;
        add(uncertain ? 'review' : 'contrast', uncertain ? 'Check text over the background.' : 'Text contrast',
          (uncertain ? '' : ratioLabel(pair) + ' · ') + pair.label,
          { field: pair.field, section: pair.section, palette: pair.palette, accent: pair.accent });
      }
    }
    if (images) {
      const count = images + ' local image' + (images === 1 ? '' : 's');
      if (platform) add('review', count, 'Uploads will be public on ' + platforms[target] + ', even in a draft.');
      else if (test || worker) add('handled', count, 'Included as inline attachments.');
      else add('review', count, 'Keep the ZIP together. Host the images or use an importer before sending.');
    }
    const blocked = items.some(i => i.group === 'block');
    const bytes = size(html);
    if (bytes > warningBytes) add('review', 'Large HTML', 'Some inboxes may clip this email. Shorten heavy sections.');
    const count = items.filter(i => !['supply', 'handled'].includes(i.group)).length;
    return { target, items, count, blocked, bytes, originalBytes: size(output.html) };
  }

  function ratioLabel(pair) {
    return (Math.floor(pair.ratio * 100) / 100).toFixed(2) + ':1 · Aim for ' + pair.min + ':1';
  }

  // Calculate only when the author opens the breakdown. Exclude the protected
  // OTP and footer. Byte deltas include responsive markup affected by the row.
  function breakdown(pack, state, total) {
    const layout = EmailCore.expand(pack, state);
    return state.order.filter(n => n !== pack.otpSection && !(pack.id === 'blank' && n === 0) && !state.hidden.includes(n))
      .map(section => ({ section, bytes: total - size(EmailCore.render(layout, { ...state, hidden: [...state.hidden, section] }).html) }))
      .sort((a, b) => b.bytes - a.bytes);
  }

  globalThis.EmailChecks = { inspect, destinations, accountTarget, accountErrors, breakdown, warningBytes };
})();
