// Shared by the static gallery and the loopback server. A project contains
// editor inputs only. Never accept compiled HTML or delivery settings from it.
(() => {
  'use strict';
  const maxBytes = 16 * 1024 * 1024;
  const actionTag = '{{action_url}}';
  const testURL = 'https://example.invalid/workbench-test';
  const { transactional } = EmailCore;
  const types = { jpg: 'image/jpeg', png: 'image/png', gif: 'image/gif', webp: 'image/webp' };
  const idOf = pack => String(pack.id ?? 'account');
  const signature = pack => pack.fields?.map(f => f.type[0] + f.section).join('.') || 'kit-1';

  function version(pack, { copies = [], styles, palette, marks }) {
    if (marks !== undefined) return 5;
    if (styles !== undefined || palette !== undefined ||
        copies.some(type => ['columns', 'hero', 'quote', 'callout', 'links', 'spacer'].includes(type))) return 4;
    if (pack.id === 'blank' || copies.some(type => typeof type === 'string')) return 3;
    return copies.length ? 2 : 1;
  }

  function project(pack, state, message = 0) {
    const v = version(pack, state);
    // Include the new block field shapes without changing legacy signatures.
    const layout = signature(v >= 3 ? EmailCore.expand(pack, state) : pack);
    return { version: v, id: idOf(pack), layout, state, message };
  }

  function check(ok) {
    if (!ok) throw new Error('Invalid or incompatible Workbench draft.');
  }
  function string(value, limit) {
    check(typeof value === 'string' && value.length <= limit);
    return value;
  }

  function restore(pack, draft) {
    check(draft && draft.id === idOf(pack));
    const { state: s, message } = draft;
    check(s && Number.isInteger(message) && message >= 0);
    const { copies = [] } = s;
    check(Array.isArray(copies) && draft.version === version(pack, s));
    const layout = draft.id === 'account' ? pack : EmailCore.expand(pack, s);
    check(draft.layout === signature(draft.version >= 3 ? layout : pack));
    const brand = string(s.brand, 65), accent = string(s.accent, 7);
    check(/^#[a-f0-9]{6}$/i.test(accent));
    if (draft.id === 'account') {
      check(!copies.length && s.styles === undefined && s.palette === undefined && s.marks === undefined);
      check(['sans', 'serif'].includes(s.headings) && Object.hasOwn(AccountKit.providers, string(s.destination, 30)));
      check(Array.isArray(s.messages) && s.messages.length === AccountKit.defaults.length && message < s.messages.length);
      const messages = AccountKit.defaults.map(({ key, name }, i) => {
        const input = s.messages[i];
        check(input?.key === key);
        const row = { key, name };
        for (const k of ['subject', 'preheader', 'headline', 'body', 'button', 'note']) {
          row[k] = string(input[k], k === 'button' ? 45 : 800);
        }
        return row;
      });
      return { state: { brand, accent, messages, destination: s.destination, headings: s.headings }, message };
    }
    pack = layout;
    const { order, hidden } = s;
    const indexes = list => Array.isArray(list) && list.length <= pack.sections.length &&
      list.every(i => Number.isInteger(i) && i >= 0 && i < pack.sections.length) && new Set(list).size === list.length;
    check(message === 0 && indexes(order) && order.length === pack.sections.length && indexes(hidden) && hidden.length < order.length);
    check(!hidden.includes(pack.otpSection));
    if (pack.id === 'blank') check(order.at(-1) === 0 && !hidden.includes(0));
    check([s.values, s.uploads].every(v => v && typeof v === 'object' && !Array.isArray(v)));
    const values = {}, uploads = {};
    for (const [k, value] of Object.entries(s.values)) {
      check(/^(0|[1-9]\d*)$/.test(k) && pack.fields[k]);
      values[k] = string(value, 5000);
    }
    for (const [k, file] of Object.entries(s.uploads)) {
      check(/^(0|[1-9]\d*)$/.test(k) && pack.fields[k]?.type === 'image' && file);
      const ext = string(file.path, 64).split('.').pop();
      check(file.path === 'images/custom-' + k + '.' + ext && Object.hasOwn(types, ext) && file.type === types[ext]);
      const data = string(file.data, 5592408);
      check(data && /^[a-zA-Z0-9+/]+={0,2}$/.test(data) && data.length % 4 === 0 && atob(data).length <= 4194304);
      const header = atob(data.slice(0, 16));
      check({ jpg: /^\xff\xd8\xff/, png: /^\x89PNG\r\n\x1a\n/, gif: /^GIF8[79]a/, webp: /^RIFF[\s\S]{4}WEBP/ }[ext].test(header));
      uploads[k] = { path: file.path, type: types[ext], data };
    }
    const state = { brand, accent, order, hidden, values, uploads };
    if (copies.length) state.copies = [...copies];
    if (s.styles) state.styles = structuredClone(s.styles);
    if (s.palette) state.palette = { ...s.palette };
    if (s.marks !== undefined) {
      state.marks = s.marks;
      EmailFormat.validate(pack, state);
      state.marks = structuredClone(s.marks);
    }
    return { state, message };
  }

  function prepare(pack, state, message = 0, worker = false) {
    const id = idOf(pack);
    if (worker && !transactional(id)) throw new Error('Cloudflare accepts transactional email only.');
    if (EmailCore.empty(pack, state)) throw new Error('Add a block to your email first.');
    let output, key;
    if (id === 'account') {
      const row = state.messages[message];
      if (!state.brand.trim() || /[{}]/.test(state.brand) ||
          Object.values(row).some(v => !v.trim() || /[{}]/.test(v))) {
        throw new Error('Complete the account email fields and remove braces.');
      }
      key = row.key;
      output = AccountKit.render(row, { ...state, destination: 'cloudflare' }, pack);
    } else {
      key = 'template-' + id;
      const { link, fallback } = EmailCore.actionFields(pack);
      const dynamic = link >= 0 &&
        !state.hidden.includes(pack.fields[link].section) && ['', '#'].includes(EmailCore.valueOf(pack, state, link));
      // Leave custom links alone. Only an unset primary action is dynamic.
      const values = { ...state.values };
      if (fallback >= 0 && !Object.hasOwn(values, fallback)) {
        const url = EmailCore.valueOf(pack, state, link);
        values[fallback] = dynamic ? actionTag : EmailCore.validURL(url) ? url : '#';
      }
      output = EmailCore.render(pack, { ...state, values }, false, dynamic ? link : -1);
      if (worker) {
        const reserved = output.active.find(f => state.values[f.index]?.includes(actionTag));
        if (reserved || state.brand.includes(actionTag)) {
          throw Object.assign(new Error('Remove the reserved action tag from your content.'), { field: reserved?.index ?? 'brand' });
        }
      }
    }
    let { subject, html, text } = output;
    if (pack.otpSection != null) {
      if (!EmailCore.validOTP(output)) throw new Error(EmailCore.otpError);
      if (!worker) {
        html = html.replace(EmailCore.otpTag, EmailCore.sampleCode);
        text = text.replace(EmailCore.otpTag, EmailCore.sampleCode);
      }
    }
    if (!subject.trim() || /[\u0000-\u001f\u007f]/.test(subject) || subject.length > 998) {
      throw new Error('Enter a single-line subject under 999 characters.');
    }
    if (!worker) {
      html = html.replaceAll(actionTag, testURL);
      text = text.replaceAll(actionTag, testURL);
    }
    const attachments = [];
    const paths = new Map();
    for (const path of output.images || []) {
      const filename = path.slice('images/'.length);
      const upload = Object.values(state.uploads).find(f => f.path === path);
      const cid = 'image-' + attachments.length + '@workbench.invalid';
      const content = upload?.data ?? EmailCore.asset(pack, path);
      const contentType = types[filename.split('.').pop()];
      if (!content || !contentType) throw new Error('Replace the missing image and try again.');
      attachments.push({ filename, contentType, content, cid });
      paths.set(path, 'cid:' + cid);
    }
    // MJML also emits image references in CSS backgrounds and Outlook VML.
    html = html.replace(/(?<=["'(])images\/[\w.-]+/g, path => paths.get(path) || path);
    return { key, subject, html, text, attachments };
  }

  globalThis.EmailDelivery = { maxBytes, transactional, project, restore, prepare };
})();
