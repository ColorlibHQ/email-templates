// Saved blocks contain only one section's field overrides and uploads. The
// markup always comes from a pack installed with this copy of Workbench.
(() => {
  'use strict';
  const { escape, portable, expand } = EmailCore;
  const store = (...args) => EmailLibrary.store('blocks', ...args);
  const scope = (pack, source) => portable(source) ? null : pack.id;

  function capture(pack, state, n) {
    const source = n < pack.sections.length ? n : state.copies?.[n - pack.sections.length];
    if (!portable(source) && !EmailCore.repeatable(pack, source)) throw new Error('Cannot save a protected section.');
    const layout = expand(pack, state);
    const fields = layout.fields.flatMap((f, i) => {
      if (f.section !== n) return [];
      const file = state.uploads[i];
      const upload = file ? { type: file.type, data: file.data, ext: file.path.split('.').pop() } : null;
      const field = { type: f.type, value: state.values[i] ?? null, upload };
      if (state.marks?.[i]) field.marks = structuredClone(state.marks[i]);
      return [field];
    });
    const saved = { version: 1, template: scope(pack, source), source, name: layout.sections[n], fields };
    if (state.styles?.[n]) {
      saved.version = 2;
      saved.style = { ...state.styles[n] };
    }
    if (fields.some(f => f.marks)) saved.version = 3;
    return saved;
  }

  function apply(pack, state, block, after) {
    const invalid = () => { throw new Error('Incompatible block.'); };
    if (!Array.isArray(block?.fields)) invalid();
    const formatted = block.fields.some(f => f?.marks !== undefined);
    if (block.version !== (formatted ? 3 : block.style === undefined ? 1 : 2) ||
        block.template !== scope(pack, block.source)) invalid();
    const next = EmailCore.insert(pack, state, block.source, after);
    if (block.style !== undefined) next.styles = { ...next.styles, [state.order.length]: block.style };
    if (formatted) next.marks = { ...next.marks };
    const layout = expand(pack, next);
    const n = layout.sections.length - 1;
    if (block.name !== layout.sections[n]) invalid();
    let offset = 0;
    layout.fields.forEach((f, i) => {
      if (f.section !== n) return;
      const saved = block.fields[offset++];
      if (saved?.type !== f.type) invalid();
      if (saved.value !== null) next.values[i] = saved.value;
      if (saved.marks !== undefined) next.marks[i] = saved.marks;
      if (saved.upload !== null) {
        const { type, data, ext } = saved.upload;
        next.uploads[i] = { type, data, path: 'images/custom-' + i + '.' + ext };
      }
    });
    if (block.fields.length !== offset) invalid();
    return EmailDelivery.restore(pack, EmailDelivery.project(pack, next)).state;
  }

  function modal(id, title, body) {
    const dialog = document.createElement('dialog');
    dialog.id = id;
    dialog.setAttribute('aria-labelledby', 'block-title');
    dialog.innerHTML = '<div class="preview-header"><h2 id="block-title">' + title +
      '</h2><button class="icon" aria-label="Close">' + EmailUI.icon('close') + '</button></div>' + body;
    document.getElementById('bench').append(dialog);
    dialog.querySelector('.icon').onclick = () => dialog.close();
    dialog.onclose = () => dialog.remove();
    dialog.showModal();
    return dialog;
  }

  function save(pack, state, n) {
    const block = capture(pack, state, n);
    const target = block.template ? 'other drafts of ' + escape(pack.name) : 'blank emails and all gallery templates';
    const dialog = modal('save-block', 'Save a block', `
      <form><label class="field">Block name<input required maxlength="80" id="block-name" value="${escape(block.name)}"></label>
      <p class="hint">Reuse this block in ${target}. Edits and any uploaded images stay in this browser.</p>
      <p role="alert"></p><button class="primary">Save block</button></form>`);
    const field = dialog.querySelector('input');
    const submit = dialog.querySelector('.primary');
    field.select();
    dialog.querySelector('form').onsubmit = async event => {
      event.preventDefault();
      const name = field.value.trim(), key = name.toLowerCase();
      if (!name || submit.disabled) return field.focus();
      submit.disabled = true;
      try {
        const old = (await store('list')).find(row => row.key === key);
        if (!dialog.open || (old && !confirm('Replace “' + old.name + '” in your saved blocks?'))) return;
        const row = { ...old, name, key, mode: 'blocks', revision: (old?.revision || 0) + 1,
          template: block.template, label: block.name, design: pack.name, updated: Date.now() };
        await store('save', old, row, block);
        dialog.close();
        EmailUI.notice('Block saved in this browser');
      } catch {
        dialog.querySelector('[role=alert]').textContent = 'Could not save this block. Check browser storage and try again.';
      } finally { submit.disabled = false; }
    };
  }

  function choose(pack, add, reuse) {
    const { icon } = EmailUI;
    const blocks = EmailPacks.blank.blocks;
    const groups = [
      ['Layout', ['columns', 'hero', 'article', 'callout']],
      ['Content', ['heading', 'paragraph', 'image', 'button']],
      ['Details', ['quote', 'links', 'divider', 'spacer']],
    ];
    const shared = groups.map(([title, types]) => {
      const tiles = types.filter(type => Object.hasOwn(blocks, type)).map(type =>
        `<button data-block="${type}">${icon('block-' + type)}${escape(blocks[type].name)}</button>`).join('');
      return tiles ? `<section aria-label="${title}"><h3>${title}</h3><div class="block-grid">${tiles}</div></section>` : '';
    }).join('');
    const native = pack.sections.map((name, n) => {
      if (!EmailCore.repeatable(pack, n)) return '';
      const fields = pack.fields.filter(f => f.section === n);
      const sample = fields.find(f => ['copy', 'button', 'alt'].includes(f.type));
      const symbol = fields.some(f => f.type === 'image') ? 'picture' : fields.some(f => f.type === 'link') ? 'link' : 'text';
      return `<button data-add="${n}">${icon(symbol)}<span>${escape(name)}
        <small>${sample ? escape(EmailCore.unescape(sample.raw)) : 'Decorative block'}</small></span>${icon('plus')}</button>`;
    }).join('');
    const dialog = modal('add-block', 'Add a block', `
      <div class="segments" role="group" aria-label="Block source">
        <button aria-pressed="true" aria-controls="starter-blocks">${icon('block-grid')} Blocks</button>
        <button aria-pressed="false" aria-controls="saved-blocks">${icon('folder')} Saved</button>
      </div>
      <div class="block-picker">
        <div id="starter-blocks">${shared}
          ${native ? '<h3>From ' + escape(pack.name) + '</h3>' + native : ''}
        </div>
        <div id="saved-blocks" hidden></div>
        <p role="alert"></p>
      </div>`);
    const saved = dialog.querySelector('#saved-blocks');
    const picker = dialog.querySelector('.block-picker');
    const alert = dialog.querySelector('[role=alert]');
    const tabs = [...dialog.querySelectorAll('[aria-controls]')];
    let rows = [];
    function list(items) {
      rows = items.sort((a, b) => b.updated - a.updated);
      saved.innerHTML = rows.map((row, i) => {
        const available = !row.template || row.template === pack.id;
        const context = row.template ? row.design + ' only' : 'All templates';
        return `<div class="saved-block"><button data-reuse="${i}" ${available ? '' : 'disabled'}>
          ${icon('plus')}<span>${escape(row.name)}<small>${escape(row.label)} · ${escape(context)}</small></span></button>
          <button data-delete="${i}" aria-label="Delete ${escape(row.name)}">${icon('remove')}</button></div>`;
      }).join('') || `<div class="blocks-empty" role="status">${icon('folder')}<h3>No saved blocks yet</h3>
        <p class="hint">Select a section in your email and choose <strong>Save block</strong> to reuse it here.</p></div>`;
    }
    // Keep native Tab, Enter, Space and Escape. Arrows follow the rendered
    // columns, including narrow windows and browser zoom.
    tabs[0].focus();
    dialog.addEventListener('close', () => {
      // Resizing across the editor breakpoint can replace the original opener.
      if (document.activeElement === document.body) {
        document.querySelector('#bench [data-action="add"]:enabled')?.focus();
      }
    });
    dialog.onkeydown = event => {
      if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
      const button = event.target;
      const index = tabs.indexOf(button);
      const key = event.key;
      if (index >= 0 && (key === 'ArrowLeft' || key === 'ArrowRight')) {
        event.preventDefault();
        tabs[1 - index].focus();
        tabs[1 - index].click();
        return;
      }
      const items = [...picker.querySelectorAll('button:enabled')].filter(el => el.getClientRects().length);
      const i = items.indexOf(button);
      if (i < 0 && (index < 0 || key !== 'ArrowDown')) return;
      const grid = button.closest('.block-grid');
      const columns = grid ? getComputedStyle(grid).gridTemplateColumns.split(' ').length : 1;
      const next = { ArrowRight: i + 1, ArrowLeft: i - 1, ArrowDown: i + columns, ArrowUp: i - columns,
        Home: 0, End: items.length - 1 }[key];
      if (next == null) return;
      event.preventDefault();
      if (next < 0) tabs[saved.hidden ? 0 : 1].focus();
      else items[Math.min(next, items.length - 1)]?.focus();
    };
    dialog.addEventListener('click', async event => {
      const button = event.target.closest('button');
      if (!button || !dialog.open) return;
      const data = button.dataset;
      const tab = button.getAttribute('aria-controls');
      alert.textContent = '';
      if (tab) {
        for (const control of tabs) {
          control.setAttribute('aria-pressed', control === button);
          dialog.querySelector('#' + control.getAttribute('aria-controls')).hidden = control !== button;
        }
        picker.scrollTop = 0;
        if (saved.hidden) return;
      }
      if (!tab) button.disabled = true;
      try {
        if (tab) list(await store('list'));
        else if ('delete' in data) {
          const row = rows[data.delete];
          if (confirm('Delete “' + row.name + '” from saved blocks? Existing emails will keep their copies.')) {
            list(await store('delete', row));
            const next = saved.children[Math.min(+data.delete, rows.length - 1)];
            (next?.querySelector('button:enabled') || tabs[1]).focus();
          }
        } else {
          const block = 'reuse' in data ? await store('open', rows[data.reuse]) : null;
          if (!dialog.open || !dialog.isConnected) return;
          if ('reuse' in data) reuse(block);
          else add(data.block ?? Number(data.add));
          dialog.close();
          const field = document.querySelector('#panel [data-key]') || document.querySelector('#panel .section-tools button:enabled');
          field?.focus({ preventScroll: true });
        }
      } catch {
        alert.textContent = tab ? 'Browser storage is unavailable. You can still add starter blocks.'
          : 'This block could not be opened or changed. Reopen the library and try again.';
        alert.scrollIntoView({ block: 'nearest' });
      } finally {
        button.disabled = false;
        if (!tab && button.isConnected && dialog.open) button.focus();
      }
    });
  }

  globalThis.EmailBlocks = { capture, apply, save, choose };
})();
