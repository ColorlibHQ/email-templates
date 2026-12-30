// Shared by the static gallery and the Node build. No DOM or network required.
(() => {
  'use strict';
  const otpTag = '{{otp_code}}';
  const sampleCode = '482913';
  const entities = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
  const decode = { amp: '&', lt: '<', gt: '>', quot: '"', '#39': "'", copy: '©', middot: '·', nbsp: '\u00a0' };
  const escape = value => value.replace(/[&<>"']/g, ch => entities[ch]);
  const unescape = value => value.replace(/&(amp|lt|gt|quot|#39|copy|middot|nbsp);/g, (_, key) => decode[key]);

  function ink(hex) {
    const [r, g, b] = hex.slice(1).match(/../g).map(pair => parseInt(pair, 16) / 255)
      .map(c => c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
    return 0.2126 * r + 0.7152 * g + 0.0722 * b > 0.17913 ? '#000000' : '#ffffff';
  }

  function draft(pack) {
    return {
      brand: pack.brand, accent: pack.accent, values: {}, uploads: {},
      order: pack.sections.map((_, i) => i), hidden: [],
    };
  }

  function valueOf(pack, state, index) {
    const field = pack.fields[index];
    if (Object.hasOwn(state.values, index)) return state.values[index];
    const value = unescape(field.raw);
    if (!field.branded || state.brand === pack.brand) return value;
    return value.replace(field.brandText || pack.brand, () => state.brand);
  }

  // Presets are ordinary copy edits, so drafts, history and server rendering
  // all use the same values. A custom edit no longer matches a stock preset.
  function presetIndex(pack, state) {
    const { options, values } = pack.presets;
    return options.findIndex((_, choice) =>
      Object.entries(values).every(([i, row]) => valueOf(pack, state, i) === row[choice]));
  }

  function withPreset(pack, state, choice) {
    if (!Number.isInteger(choice) || choice < 0 || choice >= pack.presets.options.length) {
      throw new Error('Unknown template preset.');
    }
    const values = { ...state.values };
    for (const [i, row] of Object.entries(pack.presets.values)) {
      if (choice === 0) delete values[i];
      else values[i] = row[choice];
    }
    return { ...state, values };
  }

  // Never feed user input to the compiler or concatenate it into raw attributes.
  // Empty links are explicitly unfinished drafts. URLs are for exported emails.
  function validURL(value, image = false) {
    if (!value || value === '#') return !image;
    if (/[\s"'<>\\\u0000-\u001f]/.test(value)) return false;
    if (!image && /^(mailto|tel):[^?]+/i.test(value)) return true;
    if (!/^https?:\/\//i.test(value) || (image && /[()]/.test(value))) return false;
    try {
      const url = new URL(value);
      return Boolean(url.hostname && !url.username && !url.password);
    } catch { return false; }
  }

  function render(pack, state, preview = false, actionIndex = -1) {
    const order = state.order.filter(idx => !state.hidden.includes(idx));
    if (pack.otpSection != null && !order.includes(pack.otpSection)) throw new Error('Keep the verification code visible.');
    const active = [];
    const images = new Set();
    if (!/^#[a-f0-9]{6}$/i.test(state.accent)) throw new Error('Invalid accent');
    const changed = state.accent !== pack.accent;
    const values = pack.fields.map((field, index) => {
      const val = valueOf(pack, state, index);
      const included = field.section < 0 || order.includes(field.section);
      if (included) active.push({ ...field, index, value: val });
      if (field.type === 'image') {
        if (state.uploads[index]) {
          const { path } = state.uploads[index];
          if (!/^images\/[a-zA-Z0-9_-]+\.(png|jpe?g|gif|webp)$/.test(path)) throw new Error('Invalid upload path');
          if (included) images.add(path);
          return path;
        }
        if (val === field.raw || !validURL(val, true)) {
          if (included) images.add(field.raw);
          return field.raw;
        }
      }
      if (field.type === 'link' && index === actionIndex) return '{{action_url}}';
      if (field.type === 'link' && (!val || !validURL(val))) return '#';
      if (val === unescape(field.raw)) return field.raw;
      return escape(val).replaceAll('\n', '<br/>');
    });
    function fill(parts, html) {
      const blocks = order.map(idx => {
        const part = parts[idx + 1];
        return preview && html ? '<div data-section="' + idx + '">' + part + '</div>' : part;
      });
      let result = parts[0] + blocks.join('') + parts.at(-1);
      if (pack.otpSection != null && preview && html) result = result.replace(otpTag, sampleCode);
      // MJML combines adjacent Outlook conditionals when there is no intervening raw node.
      if (html && !preview) result = result.replace(/<!\[endif\]-->\s*<!--\[if mso \| IE\]>/g, '');
      return result.replace(/WB_FIELD_(\d+)_END|#bada55|#feedcb/g, (token, n) => {
        if (token === '#bada55') return state.accent;
        if (token === '#feedcb') return changed ? ink(state.accent) : pack.foreground;
        return values[n];
      });
    }
    const subject = valueOf(pack, state, 0), preheader = valueOf(pack, state, 1);
    const mjml = fill(pack.mjml, false);
    return { html: fill(pack.html, true), mjml, subject, preheader, active, images, text: plainText(mjml) };
  }

  // Extract text from the shallow source document, before MJML expands every
  // block to nested layout tables. Append real destinations after their labels.
  function plainText(mjml) {
    const link = attrs => {
      const url = attrs.match(/\shref="([^"]+)"/)?.[1];
      return url && url !== '#' ? ' (' + url + ')' : '';
    };
    const body = mjml.split(/<mj-body\b[^>]*>/)[1].split('</mj-body>')[0];
    return unescape(body
      .replace(/<!--[\s\S]*?-->/g, '')
      .replace(/\s+/g, ' ')
      .replace(/<(mj-button|a)\b([^>]*)>([\s\S]*?)<\/\1>/gi,
        (_, tag, attrs, value) => (tag === 'a' ? '' : '\n') + value.trim() + link(attrs) + (tag === 'a' ? '' : '\n'))
      .replace(/<mj-image\b([^>]*)>/gi, (_, attrs) =>
        link(attrs) ? '\n' + (attrs.match(/\salt="([^"]+)"/)?.[1] || 'Image') + link(attrs) + '\n' : '')
      .replace(/<\/(mj-section|mj-hero)>/gi, '\n\n')
      .replace(/<\/(mj-text|tr|p|h[1-6])>|<br\s*\/?>/gi, '\n')
      .replace(/<\/td>/gi, '  ')
      .replace(/<\/span>(?=<strong)/gi, ' ')
      .replace(/<[^>]*>/g, '')
      .replace(/ *\n */g, '\n')
      .replace(/\n{3,}/g, '\n\n')
      .trim());
  }

  const otpError = 'Keep the verification code in its section and remove template tags from your edits.';
  function validOTP({ subject, html, text }) {
    return !subject.includes('{{') && [html, text].every(value =>
      value.includes(otpTag) && !value.replace(otpTag, '').includes('{{'));
  }

  const bytes = base64 => Uint8Array.from(atob(base64), c => c.charCodeAt(0));
  function files(pack, state, common) {
    const { html, mjml, text, images, subject, preheader } = render(pack, state);
    const files = {
      'index.html': html, 'template.mjml': mjml, 'partials/base.mjml': common.partial,
      'message.txt': text, 'subject.txt': subject + '\n' + preheader,
      'LICENSE-MIT': common.license,
      'README.txt': [
        'Colorlib email templates · ' + pack.name,
        ...(pack.guide ? [pack.guide] : []),
        'Open index.html alongside images/ for a local preview. The MJML source uses partials/base.mjml. Rebuild with MJML 5 and local includes enabled.',
        'Before sending, replace example copy, addresses, # links and demo photos. Use your own licensed imagery. Host images at public HTTPS URLs or use an importer that uploads them.',
        'Review the suggested subject, preview and plain text. Configure the correct unsubscribe and personalization tags in your email provider and test a draft in actual inboxes.',
        'https://github.com/ColorlibHQ/email-templates',
      ].join('\n\n'),
    };
    if (pack.otpSection != null) {
      if (!validOTP({ subject, html, text })) throw new Error(otpError);
      files['supabase.html'] = html.replace(otpTag, '{{ .Token }}');
      files['README.txt'] += '\n\nUse supabase.html for Supabase Auth. For Postmark, use index.html and message.txt with the otp_code template variable. Supply a six-digit string from your authentication service and match the expiry text to its settings. Never hard-code a real code.';
    }
    for (const path of images) {
      const upload = Object.values(state.uploads).find(file => file.path === path);
      files[path] = bytes(upload ? upload.data : pack.assets[path]);
    }
    return files;
  }

  globalThis.EmailCore = { escape, unescape, ink, draft, valueOf, presetIndex, withPreset, validURL, render, files, otpTag, sampleCode, validOTP, otpError };
})();
