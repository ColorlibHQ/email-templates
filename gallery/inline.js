// Annotate trusted template markers before substitution. Only the sandboxed
// preview receives these controls. Every export still uses the original pack.
(() => {
  'use strict';
  function annotate(layout, kit) {
    if (kit) {
      // Keep [brand] and the provider's private link out of editable markup.
      const html = layout.html.replace(/ZZ(BRAND|HEADLINE|BODY|BUTTON|NOTE)ZZ/g,
        (token, key) => '<span data-field="' + key.toLowerCase() + '">' + token + '</span>');
      return { ...layout, html };
    }
    const html = layout.html.map((part, i) => {
      if (!i || i > layout.sections.length) return part;
      return part.replace(/<img\b[^>]*>|WB_FIELD_(\d+)_END/gi, (token, key) => {
        if (!key) {
          const image = token.match(/\ssrc="WB_FIELD_(\d+)_END"/);
          return image ? token.replace('<img', '<img data-field="' + image[1] + '"') : token;
        }
        const { type } = layout.fields[key];
        if (type !== 'copy' && type !== 'button') return token;
        return '<span data-field="' + key + '" data-inline>' + token + '</span>';
      });
    });
    return { ...layout, html };
  }

  function bind(doc, { select, edit, end }) {
    const style = doc.createElement('style');
    style.textContent = [
      '[data-section],[data-field]{cursor:pointer}',
      '[data-section]:hover{outline:2px solid #947df4;outline-offset:-2px}',
      '[data-section].selected{outline:2px solid #7454ed;outline-offset:-2px}',
      '[data-field]:hover,[data-field]:focus{box-shadow:0 0 0 2px #947df4;outline:0;background:#927dfc22}',
      '[contenteditable]{cursor:text;white-space:pre-wrap;overflow-wrap:anywhere}',
      '[contenteditable]:empty{display:inline-block;min-width:1em;min-height:1em}',
    ].join('\n');
    doc.head.append(style);
    // Without plaintext-only support, fall back to the same field in the inspector.
    const probe = doc.createElement('span');
    probe.setAttribute('contenteditable', 'plaintext-only');
    if (probe.contentEditable === 'plaintext-only') {
      doc.querySelectorAll('[data-inline]').forEach(node => {
        node.contentEditable = 'plaintext-only';
        node.setAttribute('aria-label', 'Edit text');
        node.setAttribute('role', 'textbox');
      });
    }
    const section = node => node.closest('[data-section]')?.dataset.section;
    doc.addEventListener('focusin', ({ target }) => {
      if (target.isContentEditable) select(section(target), target.dataset.field, true);
    });
    doc.addEventListener('click', event => {
      event.preventDefault();
      const node = event.target.closest('[data-field]');
      if (node?.isContentEditable) return;
      select(section(event.target), node?.dataset.field, false);
    });
    doc.addEventListener('drop', event => event.preventDefault());
    doc.addEventListener('keydown', event => {
      if (!event.target.isContentEditable || event.isComposing) return;
      if (event.key === 'Escape' || (event.key === 'Enter' && !event.shiftKey)) {
        event.preventDefault();
        event.target.blur();
      }
    });
    doc.addEventListener('input', ({ target }) => {
      if (!target.isContentEditable) return;
      // Preserve the typed case even when a design uses CSS text-transform.
      const transformed = doc.defaultView.getComputedStyle(target).textTransform !== 'none';
      if (transformed) target.style.textTransform = 'none';
      const value = target.innerText.replaceAll('\u00a0', ' ');
      if (transformed) target.style.removeProperty('text-transform');
      if (value.length > 5000) target.textContent = value.slice(0, 5000);
      edit(target.dataset.field, value.slice(0, 5000));
    });
    doc.addEventListener('focusout', event => { if (event.target.isContentEditable) end(); });
  }
  globalThis.EmailInline = { annotate, bind };
})();
