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

  // The model stores plain text offsets. Inside an editable span, newlines are
  // literal text so Range.toString() also counts line breaks and emoji in UTF-16.
  function selection(doc, node) {
    const sel = doc.getSelection();
    if (!sel?.rangeCount || !node.contains(sel.anchorNode) || !node.contains(sel.focusNode)) return;
    const range = sel.getRangeAt(0);
    const prefix = doc.createRange();
    prefix.selectNodeContents(node);
    prefix.setEnd(range.startContainer, range.startOffset);
    const start = prefix.toString().length;
    return { node, key: node.dataset.field, start, end: start + range.toString().length,
      backwards: sel.anchorNode === range.endContainer && sel.anchorOffset === range.endOffset };
  }

  function point(node, offset) {
    const walker = node.ownerDocument.createTreeWalker(node, NodeFilter.SHOW_TEXT);
    while (walker.nextNode()) {
      const current = walker.currentNode;
      if (offset <= current.length) return [current, offset];
      offset -= current.length;
    }
    return [node, node.childNodes.length];
  }

  function restore({ node, start, end, backwards }) {
    node.focus({ preventScroll: true });
    const first = point(node, start), last = point(node, end);
    const sel = node.ownerDocument.getSelection();
    if (backwards) sel.setBaseAndExtent(...last, ...first);
    else sel.setBaseAndExtent(...first, ...last);
  }

  let controller;
  function close() {
    controller?.abort();
    controller = null;
  }

  function toolbar(doc, { root, eligible, value, marks, format }, signal) {
    const frame = doc.defaultView.frameElement;
    const bar = document.createElement('div');
    bar.id = 'inline-toolbar';
    bar.hidden = true;
    bar.innerHTML = `
      <div class="inline-actions" role="toolbar" aria-label="Format selected text">
        <button type="button" data-inline-action="bold" aria-label="Bold" title="Bold (Ctrl or ⌘ B)"><b>B</b></button>
        <button type="button" data-inline-action="italic" aria-label="Italic" title="Italic (Ctrl or ⌘ I)"><i>I</i></button>
        <button type="button" data-inline-action="href" title="Link (Ctrl or ⌘ K)">${EmailUI.icon('link')}<span>Link</span></button>
        <button type="button" data-inline-action="clear" title="Clear formatting (Ctrl or ⌘ \\)" aria-label="Clear formatting">
          <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round">
            <path d="M4 5h14m-7 0-3 14m6-6 6 6m0-6-6 6"/>
          </svg>
        </button>
      </div>
      <form hidden novalidate>
        <label for="inline-url">Link destination</label>
        <input id="inline-url" type="text" inputmode="url" autocomplete="off" spellcheck="false"
          placeholder="https://…" aria-describedby="inline-error">
        <small id="inline-error" role="alert"></small>
        <div>
          <button type="button" data-inline-action="unlink">Remove link</button>
          <button type="button" data-inline-action="cancel">Cancel</button>
          <button type="submit" class="primary">Apply</button>
        </div>
      </form>`;
    root.append(bar);
    signal.addEventListener('abort', () => bar.remove());
    const actions = bar.querySelector('.inline-actions'), form = bar.querySelector('form');
    const url = form.querySelector('input'), error = form.querySelector('small');
    const control = key => bar.querySelector('[data-inline-action="' + key + '"]');
    let current;

    function hide() {
      bar.hidden = true;
      actions.hidden = false;
      form.hidden = true;
      current = null;
    }
    function position() {
      if (!current) return;
      const { node, start, end } = current;
      if (!frame.isConnected || !node.isConnected) return hide();
      const bounds = frame.getBoundingClientRect();
      const range = doc.createRange();
      range.setStart(...point(node, start));
      range.setEnd(...point(node, end));
      const rect = range.getBoundingClientRect();
      const viewport = window.visualViewport;
      const top = (viewport?.offsetTop || 0) + 8, left = (viewport?.offsetLeft || 0) + 8;
      const bottom = top + (viewport?.height || innerHeight) - 16;
      const right = left + (viewport?.width || innerWidth) - 16;
      const offscreen = !bounds.width || rect.bottom < 0 || rect.top > bounds.height;
      bar.hidden = offscreen && form.hidden;
      if (bar.hidden) return;
      const x = bounds.left + rect.left + (rect.width - bar.offsetWidth) / 2;
      const y = bounds.top + rect.top - bar.offsetHeight - 9;
      const above = y >= Math.max(top, bounds.top - 8);
      bar.style.left = Math.max(left, Math.min(x, right - bar.offsetWidth)) + 'px';
      bar.style.top = Math.max(top, Math.min(above ? y : bounds.top + rect.bottom + 9, bottom - bar.offsetHeight)) + 'px';
    }
    function update() {
      if (!form.hidden || bar.contains(document.activeElement)) return;
      const node = doc.activeElement;
      if (document.activeElement !== frame || !node?.matches('[data-inline]') || !eligible(node.dataset.field)) return hide();
      const next = selection(doc, node);
      if (!next) return hide();
      const spans = marks(next.key);
      if (next.start === next.end) {
        const link = EmailFormat.links(spans).find(l => l.start <= next.start && l.end > next.start);
        if (!link) return hide();
        next.start = link.start;
        next.end = link.end;
      }
      const text = value(next.key);
      if (next.end > text.length || !text.slice(next.start, next.end).trim()) return hide();
      current = next;
      for (const key of ['bold', 'italic', 'href']) {
        const active = EmailFormat.active(spans, next.start, next.end, key);
        control(key).setAttribute('aria-pressed', Boolean(active));
        if (key === 'href') control(key).querySelector('span').textContent = active ? 'Edit link' : 'Link';
      }
      position();
    }
    function command(key) {
      if (!current) return;
      const { node, start, end, key: field } = current;
      const spans = marks(field);
      if (key === 'href') {
        url.value = EmailFormat.active(spans, start, end, 'href') || '';
        // Editing or removing the destination should keep a link intact even
        // when only part of its label was selected.
        if (url.value) {
          const link = EmailFormat.links(spans).find(l => l.start <= start && l.end >= end);
          current = { ...current, start: link.start, end: link.end };
        }
        url.removeAttribute('aria-invalid');
        error.textContent = '';
        control('unlink').hidden = !url.value;
        form.hidden = false;
        actions.hidden = true;
        position();
        url.focus({ preventScroll: true });
        url.select();
        return;
      }
      if (key !== 'cancel') {
        const prop = key === 'apply' || key === 'unlink' ? 'href' : key;
        const change = key === 'apply' ? url.value.trim() : key === 'unlink' ? '' :
          !EmailFormat.active(spans, start, end, prop);
        const next = EmailFormat.apply(spans, start, end, prop, change);
        format(field, next);
        render(node, value(field), marks(field));
      }
      const selected = current;
      hide();
      restore(selected);
      update();
    }
    form.onsubmit = event => {
      event.preventDefault();
      if (!EmailFormat.validURL(url.value.trim())) {
        error.textContent = 'Enter a valid http, https, mailto or tel link.';
        url.setAttribute('aria-invalid', 'true');
        url.focus();
        position();
      } else command('apply');
    };
    bar.onmousedown = e => { if (e.target.closest('button')) e.preventDefault(); };
    bar.onclick = e => {
      const button = e.target.closest('[data-inline-action]');
      if (button) command(button.dataset.inlineAction);
    };
    bar.onkeydown = e => {
      if (e.key === 'Escape') {
        e.preventDefault();
        command('cancel');
      } else if (form.hidden && ['ArrowLeft', 'ArrowRight'].includes(e.key)) {
        e.preventDefault();
        const buttons = [...actions.children];
        const i = buttons.indexOf(document.activeElement);
        buttons[(i + (e.key === 'ArrowLeft' ? -1 : 1) + buttons.length) % buttons.length].focus();
      }
    };
    function leave(e) {
      if (!bar.contains(e.target) && e.target !== frame) hide();
    }
    for (const event of ['pointerdown', 'focusin']) document.addEventListener(event, leave, { signal });
    doc.addEventListener('pointerdown', hide, { signal });
    doc.addEventListener('click', update, { signal });
    doc.addEventListener('focusout', () => queueMicrotask(update), { signal });
    doc.addEventListener('selectionchange', update, { signal });
    doc.addEventListener('scroll', position, { signal });
    doc.addEventListener('load', position, { capture: true, signal });
    window.addEventListener('resize', position, { signal });
    window.visualViewport?.addEventListener('resize', position, { signal });
    window.visualViewport?.addEventListener('scroll', position, { signal });
    doc.addEventListener('keydown', e => {
      if (e.isComposing || !e.target.isContentEditable) return;
      const key = e.key.toLowerCase();
      const mod = e.metaKey || e.ctrlKey;
      if (mod && (key === 'z' || key === 'y')) {
        e.preventDefault();
        root.querySelector(key === 'y' || e.shiftKey ? '#redo' : '#undo')?.click();
        return;
      }
      const shortcut = mod && ({ b: 'bold', i: 'italic', k: 'href', '\\': 'clear' })[key];
      const focus = (e.altKey && e.key === 'F10') || (e.key === 'Tab' && !e.shiftKey && !bar.hidden);
      if (!shortcut && !focus) return;
      update();
      if (!current) return;
      e.preventDefault();
      if (focus) control('bold').focus();
      else command(shortcut);
    }, { signal });
  }

  // Redraw from trusted runs, never from pasted markup. In plaintext-only
  // editors a literal newline maps to the same offset as in the draft.
  function render(node, value, marks) {
    node.innerHTML = EmailFormat.html(value, marks, true).replace(/<br\s*\/?>/gi, '\n');
  }
  function bind(doc, options) {
    close();
    const { select, edit, end, root, eligible, value, marks } = options;
    controller = new AbortController();
    const { signal } = controller;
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
        if (eligible?.(node.dataset.field)) {
          node.setAttribute('aria-keyshortcuts', 'Control+B Control+I Control+K Meta+B Meta+I Meta+K Alt+F10');
          for (const br of node.querySelectorAll('br')) br.replaceWith('\n');
        }
      });
    }
    if (root && eligible) toolbar(doc, options, signal);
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
    doc.addEventListener('input', event => {
      const { target } = event;
      if (!target.isContentEditable) return;
      // Preserve the typed case even when a design uses CSS text-transform.
      const transformed = doc.defaultView.getComputedStyle(target).textTransform !== 'none';
      if (transformed) target.style.textTransform = 'none';
      const input = target.innerText.replaceAll('\u00a0', ' ');
      if (transformed) target.style.removeProperty('text-transform');
      const key = target.dataset.field;
      const rich = eligible?.(key);
      const styled = rich && marks(key).length;
      edit(key, input.slice(0, 5000));
      if (rich && (styled || marks(key).length) && !event.isComposing) {
        const caret = selection(doc, target);
        render(target, value(key), marks(key));
        if (caret) restore(caret);
      } else if (input.length > 5000) target.textContent = input.slice(0, 5000);
    });
    doc.addEventListener('focusout', event => { if (event.target.isContentEditable) end(); });
  }
  globalThis.EmailInline = { annotate, bind, close };
})();
