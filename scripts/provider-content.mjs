// The browser supplies a validated draft, never raw provider templates.
import { randomUUID } from 'node:crypto';
import '../gallery/core.js';
import '../gallery/styles.js';
import '../gallery/packs/blank.js';
import '../gallery/kit.js';
import '../gallery/delivery.js';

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
      imageURL(field.value);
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

export function localImages(pack, state) {
  return pack.id == null ? [] : collectImages(pack, state, EmailCore.render(pack, state));
}

// Replace only actual references in the compiled MJML, including Outlook VML.
// Keep visible text, alt text and URLs that merely contain a local path intact.
export function applyImageURLs(html, urls) {
  function resolve(path, attr) {
    if (!/^images\/[\w.-]+$/.test(path)) return path;
    const url = imageURL(urls.get(path));
    return attr ? EmailCore.escape(url) : url;
  }
  const css = (value, attr) => value.replace(/url\(\s*(["']?)(images\/[\w.-]+)\1\s*\)/gi,
    (_, quote, path) => 'url(' + quote + resolve(path, attr) + quote + ')');
  return html.replace(/<style\b[^>]*>[\s\S]*?<\/style>|<[a-z][\w:-]*\b[^>]*>/gi, tag => {
    if (/^<style\b/i.test(tag)) return css(tag, false);
    return tag.replace(/(\s+)([\w:-]+)(\s*=\s*)(["'])(.*?)\4/gs, (match, ws, attr, eq, quote, value) => {
      const key = attr.toLowerCase();
      if (!['src', 'background', 'style'].includes(key)) return match;
      const next = key === 'style' ? css(value, true) : resolve(value, true);
      return ws + attr + eq + quote + next + quote;
    });
  });
}

export function providerContent(provider, operation, pack, state, message = 0) {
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
  function checkInput(value) {
    // Mautic reads even single-brace tokens. Inspect authored fields before
    // rendering so compiled CSS and Workbench's own tokens remain intact.
    if (provider === 'mautic' && /\{/.test(value)) throw new Error('Remove template directives and opening braces from the draft.');
    checkLiteral(value);
  }
  checkInput(state.brand);
  if (id === 'account') {
    // prepare() validates all fields on the selected email and supplies the fixed action tag.
    const { subject, html, text } = EmailDelivery.prepare(pack, state, message, true);
    for (const value of Object.values(state.messages[message])) checkInput(value);
    return {
      subject, html: html.replaceAll('{{action_url}}', actionHTML),
      text: text.replaceAll('{{action_url}}', action), transactional, images: [],
    };
  }

  // Render as ordinary links first. Insert only our own directives after the
  // authored content has passed validation, including post-substitution text.
  const values = { ...state.values };
  for (const value of Object.values(values)) checkInput(value);
  const marker = 'https://workbench.invalid/' + randomUUID();
  const { link, fallback } = EmailCore.actionFields(pack);
  pack = EmailCore.expand(pack, state);
  for (const [i, field] of pack.fields.entries()) {
    if (field.type !== 'link' || field.inactive || state.hidden.includes(field.section)) continue;
    const url = EmailCore.valueOf(pack, state, i);
    if (!EmailCore.validURL(url)) throw new Error('Correct invalid links before exporting.');
    if (url && url !== '#') continue;
    const label = pack.fields[i + 1];
    if (i === link || (!transactional && label?.type === 'copy' && /unsubscribe/i.test(label.raw) &&
        EmailCore.valueOf(pack, state, i + 1).trim())) values[i] = marker;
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

// Go's html/template strips HTML comments. Retain the MJML-generated Outlook
// conditionals, including VML backgrounds, after resolving their image URLs.
// User-authored copy is escaped by the renderer and never becomes a comment.
export function listmonkHTML(html) {
  return html.replace(/<!--(?:\[if (?:mso(?: \| IE)?|!mso|lte mso 11)\]>|<!\[endif\])[\s\S]*?-->/g, comment => {
    checkLiteral(comment);
    return '{{ Safe ' + JSON.stringify(comment) + ' }}';
  });
}
