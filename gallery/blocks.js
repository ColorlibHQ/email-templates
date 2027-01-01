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
      return [{ type: f.type, value: state.values[i] ?? null, upload }];
    });
    return { version: 1, template: scope(pack, source), source, name: layout.sections[n], fields };
  }

  function apply(pack, state, block, after) {
    const invalid = () => { throw new Error('Incompatible block.'); };
    if (block?.version !== 1 || block.template !== scope(pack, block.source) || !Array.isArray(block.fields)) invalid();
    const next = EmailCore.insert(pack, state, block.source, after);
    const layout = expand(pack, next);
    const n = layout.sections.length - 1;
    if (block.name !== layout.sections[n]) invalid();
    let offset = 0;
    layout.fields.forEach((f, i) => {
      if (f.section !== n) return;
      const saved = block.fields[offset++];
      if (saved?.type !== f.type) invalid();
      if (saved.value !== null) next.values[i] = saved.value;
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
    const icons = { heading: 'heading', paragraph: 'text', image: 'picture', button: 'link', article: 'article', divider: 'divider' };
    const shared = Object.entries(EmailPacks.blank.blocks).map(([type, block]) =>
      `<button data-block="${type}">${icon(icons[type])}${escape(block.name)}</button>`).join('');
    const native = pack.sections.map((name, n) => {
      if (!EmailCore.repeatable(pack, n)) return '';
      const fields = pack.fields.filter(f => f.section === n);
      const sample = fields.find(f => ['copy', 'button', 'alt'].includes(f.type));
      const symbol = fields.some(f => f.type === 'image') ? 'picture' : fields.some(f => f.type === 'link') ? 'link' : 'text';
      return `<button data-add="${n}">${icon(symbol)}<span>${escape(name)}
        <small>${sample ? escape(EmailCore.unescape(sample.raw)) : 'Decorative block'}</small></span>${icon('plus')}</button>`;
    }).join('');
    const dialog = modal('add-block', 'Add a block', `
      <div class="segments"><button aria-pressed="true" aria-controls="starter-blocks">Blocks</button>
        <button aria-pressed="false" aria-controls="saved-blocks">Saved</button></div>
      <div class="block-picker">
        <div id="starter-blocks"><div class="block-grid">${shared}</div>
          ${native ? '<h3>From ' + escape(pack.name) + '</h3>' + native : ''}
        </div>
        <div id="saved-blocks" hidden></div>
        <p role="alert"></p>
      </div>`);
    const saved = dialog.querySelector('#saved-blocks');
    const alert = dialog.querySelector('[role=alert]');
    let rows = [];
    function list(items) {
      rows = items.sort((a, b) => b.updated - a.updated);
      saved.innerHTML = rows.map((row, i) => {
        const available = !row.template || row.template === pack.id;
        const context = row.template ? row.design + ' only' : 'All templates';
        return `<div class="saved-block"><button data-reuse="${i}" ${available ? '' : 'disabled'}>
          ${icon('plus')}<span>${escape(row.name)}<small>${escape(row.label)} · ${escape(context)}</small></span></button>
          <button data-delete="${i}" aria-label="Delete ${escape(row.name)}">${icon('remove')}</button></div>`;
      }).join('') || '<p class="hint">Select a section in your email and choose Save block to reuse it here.</p>';
    }
    dialog.addEventListener('click', async event => {
      const button = event.target.closest('button');
      if (!button || !dialog.open) return;
      const data = button.dataset;
      const tab = button.getAttribute('aria-controls');
      alert.textContent = '';
      if (tab) {
        for (const control of dialog.querySelectorAll('[aria-controls]')) {
          control.setAttribute('aria-pressed', control === button);
          dialog.querySelector('#' + control.getAttribute('aria-controls')).hidden = control !== button;
        }
        dialog.querySelector('.block-picker').scrollTop = 0;
        if (saved.hidden) return;
      }
      button.disabled = true;
      try {
        if (tab) list(await store('list'));
        else if ('delete' in data) {
          const row = rows[data.delete];
          if (confirm('Delete “' + row.name + '” from saved blocks? Existing emails will keep their copies.')) {
            list(await store('delete', row));
          }
        } else {
          const block = 'reuse' in data ? await store('open', rows[data.reuse]) : null;
          if (!dialog.open || !dialog.isConnected) return;
          if ('reuse' in data) reuse(block);
          else add(data.block ?? Number(data.add));
          dialog.close();
        }
      } catch {
        alert.textContent = tab ? 'Browser storage is unavailable. You can still add starter blocks.'
          : 'This block could not be opened or changed. Reopen the library and try again.';
      } finally { button.disabled = false; }
    });
  }

  globalThis.EmailBlocks = { capture, apply, save, choose };
})();
