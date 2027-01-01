// Pure provider rendering for offline checks and local saves. No API requests.
(() => {
  'use strict';
  const { EmailCore, EmailDelivery } = globalThis;
  const types = { jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', gif: 'image/gif', webp: 'image/webp' };
  const unsubscribe = { plunk: '{{unsubscribeUrl}}', listmonk: '{{ UnsubscribeURL }}', mautic: '{unsubscribe_url}' };
  const slot = '<div style="max-width:600px;margin:0 auto">{{ template "content" . }}</div>';

  // Liquid and Go templates evaluate directives before the HTML reaches an inbox.
  // Reject opening delimiters only. Adjacent closing braces are ordinary CSS.
  function checkLiteral(value) {
    if (/\{[{%#]|<%|\$\{/.test(value)) throw new Error('Remove template directives from the draft.');
  }

  function imageURL(value) {
    if (typeof value !== 'string' || !EmailCore.validURL(value, true) || /[{}]/.test(value)) {
      throw new Error('Use an absolute HTTP or HTTPS image URL.');
    }
    checkLiteral(value);
    return value;
  }

  function collectImages(pack, state, rendered) {
    for (const field of rendered.active) {
      if (field.type === 'image' && !state.uploads[field.index] && field.value !== field.raw) {
        try { imageURL(field.value); }
        catch (error) { throw Object.assign(error, { field: field.index }); }
      }
    }
    const uploads = new Map(Object.values(state.uploads).map(file => [file.path, file.data]));
    return [...rendered.images].map(path => {
      const filename = path.slice('images/'.length);
      const content = uploads.get(path) ?? EmailCore.asset(pack, path);
      const contentType = types[filename.split('.').pop()];
      if (!content || !contentType) throw new Error('Replace the missing image and try again.');
      return { path, filename, contentType, content };
    });
  }

  function localImages(pack, state) {
    return pack.id == null ? [] : collectImages(pack, state, EmailCore.render(pack, state));
  }

  // Keep the sidebar's field-level explanations tied to the exact substitutions
  // performed by the companion. Only unset, visible links can become tokens.
  function bindings(base, state) {
    const links = new Map();
    if (base.id == null) return links;
    const { link } = EmailCore.actionFields(base);
    const marketing = !EmailDelivery.transactional(base.id);
    const layout = EmailCore.expand(base, state);
    for (const [i, field] of layout.fields.entries()) {
      if (field.type !== 'link' || field.inactive || state.hidden.includes(field.section)) continue;
      const url = EmailCore.valueOf(layout, state, i);
      if (url && url !== '#') continue;
      const label = layout.fields[i + 1];
      if (i === link) links.set(i, 'action_url');
      else if (marketing && label?.type === 'copy' && /unsubscribe/i.test(label.raw) &&
          EmailCore.valueOf(layout, state, i + 1).trim()) links.set(i, 'unsubscribe');
    }
    return links;
  }

  function providerContent(provider, operation, pack, state, message = 0) {
    if (!Object.hasOwn(unsubscribe, provider) || !['campaign', 'template'].includes(operation)) {
      throw new Error('Unknown provider or export type.');
    }
    const id = String(pack.id ?? 'account');
    const transactional = EmailDelivery.transactional(id);
    if (EmailCore.empty(pack, state)) throw new Error('Add a block to your email first.');
    if (transactional && operation === 'campaign') throw new Error('Save transactional emails as templates.');
    if (provider === 'mautic' && operation === 'campaign') throw new Error('Mautic supports unpublished templates only.');
    const field = pack.otpSection != null ? 'otp_code' : 'action_url';
    const action = provider === 'listmonk' ? '{{ .Tx.Data.' + field + ' }}'
      : provider === 'mautic' ? '{' + field + '}' : '{{' + field + '}}';
    const actionHTML = provider === 'plunk' ? '{{' + field + ' | escape}}' : action;
    function checkInput(value, index) {
      // Mautic reads even single-brace tokens. Inspect authored fields before
      // rendering so compiled CSS and Workbench's own tokens remain intact.
      try {
        if (provider === 'mautic' && /\{/.test(value)) throw new Error('Remove template directives and opening braces from the draft.');
        checkLiteral(value);
      } catch (error) {
        throw Object.assign(error, { field: index });
      }
    }
    checkInput(state.brand, 'brand');
    if (id === 'account') {
      // prepare() validates all fields on the selected email and supplies the fixed action tag.
      const { subject, html, text } = EmailDelivery.prepare(pack, state, message, true);
      for (const [key, value] of Object.entries(state.messages[message])) checkInput(value, key);
      return {
        subject, html: html.replaceAll('{{action_url}}', actionHTML),
        text: text.replaceAll('{{action_url}}', action), transactional, images: [],
      };
    }

    // Render as ordinary links first. Insert only our own directives after the
    // authored content has passed validation, including post-substitution text.
    const values = { ...state.values };
    const marker = 'https://workbench.invalid/' + crypto.getRandomValues(new Uint32Array(4)).join('-');
    const managed = bindings(pack, state);
    const { link, fallback } = EmailCore.actionFields(pack);
    pack = EmailCore.expand(pack, state);
    for (const [i, field] of pack.fields.entries()) {
      if (field.inactive || state.hidden.includes(field.section)) continue;
      if (Object.hasOwn(values, i)) checkInput(values[i], i);
      if (field.type !== 'link') continue;
      if (!EmailCore.validURL(EmailCore.valueOf(pack, state, i))) {
        throw Object.assign(new Error('Correct invalid links before exporting.'), { field: i });
      }
      if (managed.has(i)) values[i] = marker;
    }
    if (fallback >= 0 && !Object.hasOwn(values, fallback)) values[fallback] = values[link] || '#';
    const rendered = EmailCore.render(pack, { ...state, values });
    const { subject } = rendered;
    let { html, text } = rendered;
    if (pack.otpSection != null) {
      if (!EmailCore.validOTP(rendered)) throw new Error(EmailCore.otpError);
      html = html.replace(EmailCore.otpTag, marker);
      text = text.replace(EmailCore.otpTag, marker);
    }
    if (!subject.trim() || /[\u0000-\u001f\u007f]/.test(subject) || subject.length > 998) {
      throw new Error('Enter a single-line subject under 999 characters.');
    }
    for (const value of [subject, html, text]) checkLiteral(value);
    const images = collectImages(pack, state, rendered);

    if (!transactional) {
      const tag = unsubscribe[provider];
      if (!html.includes(marker)) {
        const fallback = '<p style="text-align:center"><a href="' + tag + '">Unsubscribe</a></p>';
        html = html.replace('</body>', fallback + '</body>');
      }
      if (!text.includes(marker)) text = (text + '\n\nUnsubscribe: ' + tag).trim();
      if (provider === 'listmonk' && operation === 'template') html = html.replace('</body>', slot + '</body>');
    }
    return {
      subject,
      html: html.replaceAll(marker, transactional ? actionHTML : unsubscribe[provider]),
      text: text.replaceAll(marker, transactional ? action : unsubscribe[provider]),
      transactional, images,
    };
  }

  globalThis.EmailPlatformContent = { bindings, providerContent, localImages, imageURL, checkLiteral, unsubscribe };
})();
