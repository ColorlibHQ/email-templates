// Plain text stays separate from formatting. Offsets are UTF-16 indices,
// like DOM selections, and end just before the first unselected character.
(() => {
  'use strict';
  const { escape, validURL: allowed } = EmailCore;
  const properties = ['bold', 'italic', 'href'];
  const validURL = url => typeof url === 'string' && url.length > 0 && url.length <= 2048 &&
    url !== '#' && !/[{}\x7f]/.test(url) && allowed(url);
  const boundary = (text, i) => !(i > 0 && i < text.length &&
    /[\ud800-\udbff]/.test(text[i - 1]) && /[\udc00-\udfff]/.test(text[i]));

  // Derive eligibility from the trusted source, including the original
  // column slots when a column is temporarily hidden or set to image-only.
  function eligible(layout, index) {
    const field = layout.fields?.[index];
    if (field?.type !== 'copy' || field.branded || field.section < 0 ||
        field.section === layout.otpSection || /^footer\b/i.test(layout.sections[field.section]) ||
        +index === EmailCore.actionFields(layout).fallback) return false;
    let part = layout.mjml[field.section + 1];
    if (field.inactive) {
      part = EmailPacks.blank.blocks.columns.mjml;
      index -= layout.fields.findIndex(f => f.section === field.section);
    }
    const position = part.indexOf('WB_FIELD_' + index + '_END');
    if (position < 0) return false;
    const before = part.slice(0, position);
    // Never make an attribute or an existing anchor label into rich text.
    return before.lastIndexOf('>') > before.lastIndexOf('<') &&
      !/<a\b[^>]*>(?:(?!<\/a>)[\s\S])*$/i.test(before);
  }

  function append(out, start, end, source) {
    if (start >= end || !(source.bold || source.italic || source.href)) return;
    const last = out.at(-1);
    if (last?.end === start && properties.every(k => last[k] === source[k])) {
      last.end = end;
      return;
    }
    const mark = { start, end };
    for (const key of properties) if (source[key]) mark[key] = source[key];
    out.push(mark);
  }

  function links(marks = []) {
    const results = [];
    for (const { start, end, href } of marks) if (href) append(results, start, end, { href });
    return results;
  }

  function active(marks, start, end, key) {
    let pos = start, value;
    for (const mark of marks) {
      if (mark.end <= pos) continue;
      if (mark.start > pos || !mark[key] || (value && value !== mark[key])) return false;
      value = mark[key];
      pos = mark.end;
      if (pos >= end) return value;
    }
    return false;
  }

  // Split once at the boundaries of the selection. Unrelated marks survive,
  // so bolding part of a link never creates two links or two URL controls.
  function apply(marks, start, end, key, value) {
    if (!Number.isInteger(start) || !Number.isInteger(end) || start < 0 || end <= start ||
        (!properties.includes(key) && key !== 'clear') || (key === 'href' && value && !validURL(value))) {
      throw new Error('Invalid text selection or link.');
    }
    const out = [];
    const selected = (lo, hi, mark) => {
      if (key !== 'clear') append(out, lo, hi, { ...mark, [key]: value || undefined });
    };
    let pos = start;
    for (const mark of marks) {
      if (mark.start >= end && pos < end) {
        selected(pos, end);
        pos = end;
      }
      if (mark.end <= start || mark.start >= end) {
        append(out, mark.start, mark.end, mark);
        continue;
      }
      append(out, mark.start, start, mark);
      selected(pos, mark.start);
      pos = Math.min(end, mark.end);
      selected(Math.max(start, mark.start), pos, mark);
      append(out, end, mark.end, mark);
    }
    selected(pos, end);
    return out;
  }

  // Preserve unchanged prefix/suffix runs on edits from either the canvas or
  // inspector. Insertions inside a run inherit it. Outside its edges they don't.
  function rebase(marks, before, after) {
    if (before === after) return marks;
    let lo = 0, hi = before.length, next = after.length;
    while (lo < hi && lo < next && before[lo] === after[lo]) lo++;
    if (!boundary(before, lo) || !boundary(after, lo)) lo--;
    while (hi > lo && next > lo && before[hi - 1] === after[next - 1]) { hi--; next--; }
    if (!boundary(before, hi) || !boundary(after, next)) { hi++; next++; }
    const inherited = {};
    for (const key of properties) {
      const match = hi > lo ? active(marks, lo, hi, key)
        : lo && lo < before.length && active(marks, lo - 1, lo + 1, key);
      if (match) inherited[key] = match;
    }
    const out = [];
    for (const mark of marks) append(out, mark.start, Math.min(mark.end, lo), mark);
    append(out, lo, next, inherited);
    for (const mark of marks) append(out, Math.max(mark.start, hi) + next - hi, mark.end + next - hi, mark);
    return out;
  }

  function set(state, index, list) {
    const marks = { ...state.marks, [index]: list };
    if (!list.length) delete marks[index];
    const next = { ...state };
    if (Object.keys(marks).length) next.marks = marks;
    else delete next.marks;
    return next;
  }

  // No imported HTML, CSS, arbitrary attributes or executable templates.
  function validate(layout, state) {
    const invalid = () => { throw new Error('Invalid or incompatible Workbench draft formatting.'); };
    const input = state.marks;
    if (!input || typeof input !== 'object' || Array.isArray(input) || !Object.keys(input).length) invalid();
    for (const [key, list] of Object.entries(input)) {
      if (!/^(0|[1-9]\d*)$/.test(key) || !eligible(layout, key) || !Array.isArray(list) || !list.length) invalid();
      const text = EmailCore.valueOf(layout, state, key);
      let offset = 0;
      for (const mark of list) {
        if (!mark || typeof mark !== 'object' || Array.isArray(mark)) invalid();
        const { start, end } = mark;
        if (!Number.isInteger(start) || !Number.isInteger(end) || start < offset || start >= end ||
            end > text.length || !boundary(text, start) || !boundary(text, end) ||
            !properties.some(k => mark[k])) invalid();
        for (const k of Object.keys(mark)) {
          if (k === 'start' || k === 'end') continue;
          if (!properties.includes(k) || (k === 'href' ? !validURL(mark[k]) : mark[k] !== true)) invalid();
        }
        offset = end;
      }
    }
  }

  function html(text, marks, preview = false) {
    const encode = value => escape(value).replaceAll('\n', '<br/>');
    let result = '', offset = 0, href;
    for (const mark of marks) {
      if (href && (offset !== mark.start || mark.href !== href)) {
        result += '</a>';
        href = undefined;
      }
      result += encode(text.slice(offset, mark.start));
      if (mark.href && !href) {
        if (!validURL(mark.href)) throw new Error('Invalid inline link.');
        href = mark.href;
        result += '<a' + (preview ? '' : ' href="' + escape(href) + '"') +
          ' style="color:inherit;text-decoration:underline;">';
      }
      let part = encode(text.slice(mark.start, mark.end));
      if (mark.italic) part = '<em>' + part + '</em>';
      if (mark.bold) part = '<strong>' + part + '</strong>';
      result += part;
      offset = mark.end;
    }
    return result + (href ? '</a>' : '') + encode(text.slice(offset));
  }
  globalThis.EmailFormat = { eligible, validURL, apply, active, links, rebase, set, validate, html };
})();
