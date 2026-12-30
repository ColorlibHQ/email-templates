// Shared by the static gallery and the loopback server. A project contains
// editor inputs only. Never accept compiled HTML or delivery settings from it.
(() => {
  'use strict';
  const maxBytes = 16 * 1024 * 1024;
  const actionTag = '{{action_url}}';
  const testURL = 'https://example.invalid/workbench-test';
  const transactional = id => id === 'account' || ['10', '11', '21', '22', '23', '29', '30', '31', '34', '35', '39', '40', '41', '44', '45', '48'].includes(String(id));
  const types = { jpg: 'image/jpeg', png: 'image/png', gif: 'image/gif', webp: 'image/webp' };
  const idOf = pack => String(pack.id ?? 'account');
  const signature = pack => pack.fields?.map(f => f.type[0] + f.section).join('.') || 'kit-1';

  function project(pack, state, message = 0) {
    return { version: 1, id: idOf(pack), layout: signature(pack), state, message };
  }

  function check(ok) {
    if (!ok) throw new Error('Invalid or incompatible Workbench draft.');
  }
  function string(value, limit) {
    check(typeof value === 'string' && value.length <= limit);
    return value;
  }

  function restore(pack, draft) {
    check(draft?.version === 1 && draft.id === idOf(pack) && draft.layout === signature(pack));
    const { state: s, message } = draft;
    check(s && Number.isInteger(message) && message >= 0);
    const brand = string(s.brand, 65), accent = string(s.accent, 7);
    check(/^#[a-f0-9]{6}$/i.test(accent));
    if (draft.id === 'account') {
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
    const { order, hidden } = s;
    const indexes = list => Array.isArray(list) && list.length <= pack.sections.length &&
      list.every(i => Number.isInteger(i) && i >= 0 && i < pack.sections.length) && new Set(list).size === list.length;
    check(message === 0 && indexes(order) && order.length === pack.sections.length && indexes(hidden) && hidden.length < order.length);
    check(!hidden.includes(pack.otpSection));
    check(s.values && s.uploads && typeof s.values === 'object' && typeof s.uploads === 'object');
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
    return { state: { brand, accent, order, hidden, values, uploads }, message };
  }

  function prepare(pack, state, message = 0, worker = false) {
    const id = idOf(pack);
    if (worker && !transactional(id)) throw new Error('Cloudflare accepts transactional email only.');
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
      const button = pack.fields.findIndex(f => f.type === 'button');
      const link = button - 1;
      const dynamic = transactional(id) && pack.fields[link]?.type === 'link' &&
        !state.hidden.includes(pack.fields[link].section) && ['', '#'].includes(EmailCore.valueOf(pack, state, link));
      // Leave custom links alone. Only an unset primary action is dynamic.
      const values = { ...state.values };
      if (worker && [state.brand, ...Object.values(values)].some(v => v.includes(actionTag))) {
        throw new Error('Remove the reserved action tag from your content.');
      }
      if (id === '23') {
        const fallback = pack.fields.findIndex(f => f.raw.startsWith('https://strata.app/reset?'));
        const url = EmailCore.valueOf(pack, state, link);
        if (fallback >= 0 && !Object.hasOwn(values, fallback)) {
          values[fallback] = dynamic ? actionTag : EmailCore.validURL(url) ? url : '#';
        }
      }
      output = EmailCore.render(pack, { ...state, values }, false, dynamic ? link : -1);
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
      const content = upload?.data ?? pack.assets[path];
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
