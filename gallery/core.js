// Shared by the static gallery and the Node build. No DOM or network required.
(() => {
  'use strict';
  const otpTag = '{{otp_code}}';
  const sampleCode = '482913';
  const transactional = id => id === 'account' || ['10', '11', '21', '22', '23', '29', '30', '31', '34', '35', '39', '40', '41', '44', '45', '48'].includes(String(id));
  const maxCopies = 12;
  const limit = pack => pack.id === 'blank' ? 32 : maxCopies;
  const blocks = () => globalThis.EmailPacks?.blank?.blocks || {};
  const portable = type => typeof type === 'string' && Object.hasOwn(blocks(), type);
  const asset = (pack, path) => pack.assets[path] ?? globalThis.EmailPacks?.blank?.assets[path];
  const empty = (pack, state) => pack.id === 'blank' && !state.order.some(i => i !== 0 && !state.hidden.includes(i));
  // A shallow copy of the expanded pack can carry preview annotations into render().
  const expanded = Symbol('expanded');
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

  // The primary transactional button and its plain URL fallback are one action.
  function actionFields(pack) {
    const button = transactional(pack.id) ? pack.fields.findIndex(f => f.type === 'button') : -1;
    const link = button > 0 && pack.fields[button - 1].type === 'link' ? button - 1 : -1;
    const fallback = String(pack.id) === '23' ? pack.fields.findIndex(f => f.raw.startsWith('https://strata.app/reset?')) : -1;
    return { link, fallback };
  }

  function repeatable(base, n) {
    if (!Number.isInteger(n) || !base.sections?.[n] || n === base.otpSection || /^footer\b/i.test(base.sections[n])) return false;
    const { link, fallback } = actionFields(base);
    return !base.fields.some((f, i) => f.section === n &&
      (i === link || i === fallback || /unsubscribe/i.test(f.raw)));
  }

  // Keep original field and section IDs stable. Drafts select trusted
  // fragments by local section number or shared block name, never markup.
  function expand(base, state) {
    const { copies = [] } = state;
    if (!Array.isArray(copies) || copies.length > limit(base)) throw new Error('Invalid Workbench draft sections.');
    if (!base[expanded] && (state.styles !== undefined || state.palette !== undefined)) EmailStyles.check(base, state);
    if (!copies.length || base[expanded]) return base;
    if (!base.sections) throw new Error('This draft does not support sections.');
    const sections = [...base.sections], fields = [...base.fields];
    const html = base.html.slice(0, -1), mjml = base.mjml.slice(0, -1);
    const wide = /<mj-body\b[^>]*width="640px"/.test(mjml[0]);
    for (const n of copies) {
      const section = sections.length;
      const block = portable(n) ? EmailStyles.fragment(n, blocks()[n], state.styles?.[section], wide) : null;
      if (!block && !repeatable(base, n)) throw new Error('Invalid Workbench draft section.');
      sections.push(block ? blocks()[n].name : base.sections[n]);
      const indexes = new Map();
      (block || base).fields.forEach((field, i) => {
        if (!block && field.section !== n) return;
        indexes.set(i, fields.length);
        fields.push({ ...field, section });
      });
      const remap = part => part.replace(/WB_FIELD_(\d+)_END/g, (_, i) => 'WB_FIELD_' + indexes.get(+i) + '_END');
      html.push(remap(block ? block.html : base.html[n + 1]));
      mjml.push(remap(block ? block.mjml : base.mjml[n + 1]));
    }
    html.push(base.html.at(-1));
    mjml.push(base.mjml.at(-1));
    return { ...base, [expanded]: true, sections, fields, html, mjml };
  }

  function copyField(state, i, next, j) {
    if (Object.hasOwn(state.values, i)) next.values[j] = state.values[i];
    if (state.marks?.[i]) {
      if (!next.marks || next.marks === state.marks) next.marks = { ...next.marks };
      next.marks[j] = structuredClone(state.marks[i]);
    }
    const file = state.uploads[i];
    if (file) next.uploads[j] = { ...file, path: 'images/custom-' + j + '.' + file.path.split('.').pop() };
  }

  function insert(base, state, source, after) {
    if (!base.sections || (!portable(source) && !repeatable(base, source))) throw new Error('This section cannot be repeated.');
    if (state.copies?.length >= limit(base)) throw new Error('Remove a copy before adding another section.');
    const next = {
      ...state, copies: [...(state.copies || []), source], order: [...state.order], hidden: [...state.hidden],
      values: { ...state.values }, uploads: { ...state.uploads },
    };
    const footer = base.id === 'blank' ? 0 : base.sections.findIndex(name => /^footer\b/i.test(name));
    const end = state.order.indexOf(footer);
    const position = state.order.indexOf(after);
    const at = position >= 0 && after !== footer ? position + 1 : end >= 0 ? end : state.order.length;
    next.order.splice(at, 0, state.order.length);
    return next;
  }

  function duplicate(base, state, n, fresh = false) {
    const pack = expand(base, state);
    const source = n < base.sections.length ? n : state.copies?.[n - base.sections.length];
    if (!state.order.includes(n)) throw new Error('This section cannot be repeated.');
    const next = insert(base, state, source, n);
    if (!fresh) {
      if (state.styles?.[n]) next.styles = { ...state.styles, [state.order.length]: { ...state.styles[n] } };
      let j = pack.fields.length;
      pack.fields.forEach((field, i) => {
        if (field.section === n) copyField(state, i, next, j++);
      });
    }
    return next;
  }

  function removeCopy(base, state, n) {
    const pack = expand(base, state);
    const offset = n - base.sections.length;
    if (!Number.isInteger(n) || offset < 0 || n >= pack.sections.length) throw new Error('Choose a copy to remove.');
    const renumber = list => list.filter(i => i !== n).map(i => i > n ? i - 1 : i);
    const next = { ...state, order: renumber(state.order), hidden: renumber(state.hidden), values: {}, uploads: {} };
    delete next.marks;
    // Reveal the original when the removed copy was the only visible section.
    if (next.hidden.length === next.order.length) {
      const original = portable(state.copies[offset]) ? 0 : state.copies[offset];
      next.hidden = next.hidden.filter(i => i !== original);
    }
    if (state.copies.length === 1) delete next.copies;
    else next.copies = state.copies.filter((_, i) => i !== offset);
    if (state.styles) {
      next.styles = {};
      for (const [i, style] of Object.entries(state.styles)) {
        if (+i !== n) next.styles[+i > n ? +i - 1 : +i] = style;
      }
      if (!Object.keys(next.styles).length) delete next.styles;
    }
    let j = 0;
    pack.fields.forEach((field, i) => {
      if (field.section !== n) copyField(state, i, next, j++);
    });
    return next;
  }

  function valueOf(pack, state, index) {
    const field = pack.fields[index] ?? expand(pack, state).fields[index];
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
    const marks = { ...state.marks };
    for (const [i, row] of Object.entries(pack.presets.values)) {
      if (marks[i]) {
        marks[i] = EmailFormat.rebase(marks[i], valueOf(pack, state, i), row[choice]);
        if (!marks[i].length) delete marks[i];
      }
      if (choice === 0) delete values[i];
      else values[i] = row[choice];
    }
    const next = { ...state, values };
    if (Object.keys(marks).length) next.marks = marks;
    else delete next.marks;
    return next;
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
    pack = expand(pack, state);
    if (state.marks !== undefined) EmailFormat.validate(pack, state);
    const order = state.order.filter(idx => !state.hidden.includes(idx));
    if (pack.otpSection != null && !order.includes(pack.otpSection)) throw new Error('Keep the verification code visible.');
    const active = [];
    const images = new Set();
    if (!/^#[a-f0-9]{6}$/i.test(state.accent)) throw new Error('Invalid accent');
    const changed = state.accent !== pack.accent;
    const values = pack.fields.map((field, index) => {
      const val = valueOf(pack, state, index);
      const included = !field.inactive && (field.section < 0 || order.includes(field.section));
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
      if (state.marks?.[index]) return EmailFormat.html(val, state.marks[index], preview);
      if (val === unescape(field.raw)) return field.raw;
      return escape(val).replaceAll('\n', '<br/>');
    });
    function fill(parts, html) {
      const paint = part => state.palette ? EmailStyles.recolor(part, state.palette) : part;
      const originals = pack.sections.length - (state.copies?.length || 0);
      const blocks = order.map(idx => {
        const part = portable(state.copies?.[idx - originals]) ? parts[idx + 1] : paint(parts[idx + 1]);
        return preview && html ? '<div data-section="' + idx + '">' + part + '</div>' : part;
      });
      const body = blocks.join('');
      const header = html && state.copies?.includes('columns') ? EmailStyles.responsive(parts[0], body) : parts[0];
      let result = paint(header) + body + parts.at(-1);
      if (pack.id === 'blank' && html) {
        // MJML omits these optional elements when the inbox fields are empty.
        if (!values[0]) result = result.replace('aria-label="WB_FIELD_0_END" ', '');
        if (!values[1]) result = result.replace(/    <div [^>]+>WB_FIELD_1_END<\/div>\n  \n/, '');
      }
      if (pack.otpSection != null && preview && html) result = result.replace(otpTag, sampleCode);
      // MJML combines adjacent Outlook conditionals when there is no intervening raw node.
      if (html && !preview) result = result.replace(/<!\[endif\]-->\s*<!--\[if mso \| IE\]>/g, '');
      return result.replace(/WB_FIELD_(\d+)_END|WB_HEX_([0-9a-fA-F]{6})_END|#bada55|#feedcb/g, (token, n, hex) => {
        if (hex) return '#' + hex;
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
      files[path] = bytes(upload ? upload.data : asset(pack, path));
    }
    return files;
  }

  globalThis.EmailCore = {
    escape, unescape, ink, draft, valueOf, presetIndex, withPreset, validURL, render, files,
    otpTag, sampleCode, validOTP, otpError, transactional, actionFields,
    maxCopies, limit, asset, empty, portable, repeatable, expand, insert, duplicate, removeCopy,
  };
})();
