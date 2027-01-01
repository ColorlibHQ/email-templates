// Browser-local saves. Keep large drafts out of the list and update
// the index and its corresponding draft in a single transaction.
(() => {
  'use strict';
  const { escape, ink } = EmailCore;
  const { icon, notice } = EmailUI;

  function connect() {
    return new Promise((resolve, reject) => {
      const request = indexedDB.open('colorlib-email-workbench', 2);
      request.onupgradeneeded = event => {
        const db = request.result;
        if (event.oldVersion < 1) {
          const entries = db.createObjectStore('entries', { keyPath: 'id', autoIncrement: true });
          entries.createIndex('mode', 'mode');
          entries.createIndex('name', ['mode', 'key'], { unique: true });
          db.createObjectStore('drafts');
        }
        // Existing snapshots with inline uploads remain readable. They use
        // shared images the next time their owner explicitly updates them.
        db.createObjectStore('images');
        request.transaction.objectStore('entries').createIndex('images', 'images', { multiEntry: true });
      };
      request.onerror = () => reject(request.error);
      request.onsuccess = () => resolve(request.result);
      request.onblocked = () => {
        request.onsuccess = () => request.result.close();
        reject(new Error('blocked'));
      };
    });
  }

  // Hash before opening a transaction. Immutable upload objects survive
  // ordinary copy edits, so typing does not re-hash or rewrite image bytes.
  const keys = new WeakMap();
  function bytes(data) {
    if (Uint8Array.fromBase64) return Uint8Array.fromBase64(data);
    const raw = atob(data), result = new Uint8Array(raw.length);
    for (let i = 0; i < raw.length; i++) result[i] = raw.charCodeAt(i);
    return result;
  }

  async function detach(draft, files) {
    if (!crypto.subtle) return draft;
    async function reference(file) {
      if (!file) return null;
      let key = keys.get(file);
      if (!key) {
        const digest = await crypto.subtle.digest('SHA-256', bytes(file.data));
        key = btoa(String.fromCharCode(...new Uint8Array(digest)));
        keys.set(file, key);
      }
      files.set(key, file);
      const { data, ...rest } = file;
      return { ...rest, image: key };
    }
    if (draft.fields) {
      const fields = await Promise.all(draft.fields.map(async f => ({ ...f, upload: await reference(f.upload) })));
      return { ...draft, fields };
    }
    if (!draft.state.uploads) return draft;
    const uploads = {};
    for (const [i, file] of Object.entries(draft.state.uploads)) uploads[i] = await reference(file);
    return { ...draft, state: { ...draft.state, uploads } };
  }

  function base64(blob) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result.split(',')[1]);
      reader.onerror = () => reject(reader.error);
      reader.readAsDataURL(blob);
    });
  }
  async function attach(draft, reads) {
    const uploads = draft.fields ? draft.fields.map(f => f.upload) : Object.values(draft.state.uploads || {});
    const loaded = new Map();
    for (const file of uploads) {
      if (!file?.image) continue;
      const key = file.image;
      if (!loaded.has(key)) loaded.set(key, await base64(reads.get(key).result));
      file.data = loaded.get(key);
      delete file.image;
      keys.set(file, key);
    }
    return draft;
  }

  async function store(mode, action, previous, next, draft) {
    const files = new Map(), reads = new Map();
    if (draft) draft = await detach(draft, files);
    const db = await connect();
    try {
      const read = action === 'list' || action === 'open';
      const tx = db.transaction(['entries', 'drafts', 'images'], read ? 'readonly' : 'readwrite');
      const entries = tx.objectStore('entries'), drafts = tx.objectStore('drafts'), images = tx.objectStore('images');
      return await new Promise((resolve, reject) => {
        let result;
        tx.oncomplete = () => resolve(reads.size ? attach(result.result, reads) : result.result);
        tx.onabort = () => reject(tx.error || new Error('conflict'));
        function run(old) {
          if (action === 'open') {
            result = drafts.get(previous.id);
            for (const key of old.images || []) reads.set(key, images.get(key));
            return;
          }
          if (action === 'delete') {
            entries.delete(previous.id);
            drafts.delete(previous.id);
          } else if (next) {
            if (draft) next = { ...next, images: [...files.keys()] };
            const write = entries.put(next);
            if (draft) write.onsuccess = () => drafts.put(draft, write.result);
            if (action === 'autosave') result = write;
          }
          // Check ownership after the entry change, inside the same transaction.
          // Deleting an autosave cannot orphan a named project or a saved block.
          if (draft || action === 'delete') {
            for (const [key, file] of files) {
              if (old?.images?.includes(key)) continue;
              const found = images.getKey(key);
              found.onsuccess = () => {
                if (!found.result) images.put(new Blob([bytes(file.data)], { type: file.type }), key);
              };
            }
            for (const key of old?.images || []) {
              if (files.has(key)) continue;
              const count = entries.index('images').count(key);
              count.onsuccess = () => { if (!count.result) images.delete(key); };
            }
          }
          if (!result) result = entries.index('mode').getAll(mode);
        }
        if (!previous) return run();
        // A second tab may have changed the item since the dialog opened.
        const check = entries.get(previous.id);
        check.onsuccess = () => {
          if (check.result?.mode !== mode || check.result.revision !== previous.revision) return tx.abort();
          run(check.result);
        };
      });
    } finally { db.close(); }
  }

  const contacts = ['website', 'email', 'address'];
  function profileOf(state, fields = state) {
    if (typeof state?.brand !== 'string' || state.brand.length > 65 || !state.brand.trim() ||
        /[{}<>\u0000-\u001f\u007f]/.test(state.brand) || typeof state.accent !== 'string' ||
        !/^#[a-f0-9]{6}$/i.test(state.accent)) return null;
    const profile = { brand: state.brand.trim(), accent: state.accent };
    for (const key of contacts) {
      const value = fields[key] ?? '';
      if (typeof value !== 'string' || /[{}<>\u0000-\u001f\u007f]/.test(value)) return null;
      profile[key] = value.trim();
    }
    const { website, email, address } = profile;
    if (website) {
      if (website.length > 2048 || !/^https:\/\//i.test(website) || !EmailCore.validURL(website)) return null;
      const host = new URL(website).hostname;
      if (!/\.[a-z][a-z0-9-]+$/i.test(host) || /\.(localhost|local|internal)$/i.test(host)) return null;
    }
    if (email && (email.length > 254 || !/^[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}$/i.test(email) ||
      /(^\.|\.@|@\.|\.\.)/.test(email))) return null;
    return address.length <= 300 ? profile : null;
  }
  function templateName(id) {
    if (id === 'account') return 'Account kit';
    if (id === 'blank') return 'Blank email';
    const row = EmailCatalog.find(t => String(t.id) === id);
    return row ? row.name + ' · ' + row.id : '';
  }
  function swatch({ brand, accent }) {
    return `<span class="library-swatch" aria-hidden="true" style="background:${accent};color:${ink(accent)}">${escape([...brand][0])}</span>`;
  }

  function open({ mode, pack, project, onImport, onBrand }) {
    const root = document.getElementById('bench');
    if (root.querySelector('#library-dialog[open]')) return;
    const projects = mode === 'projects';
    const noun = projects ? 'project' : 'profile';
    const current = profileOf(project.state, {});
    const dialog = document.createElement('dialog');
    dialog.id = 'library-dialog';
    dialog.dataset.mode = mode;
    dialog.setAttribute('aria-labelledby', 'library-title');
    dialog.innerHTML = `
      <div class="preview-header">
        <h2 id="library-title">${projects ? 'Projects' : 'Brand profiles'}</h2>
        <button class="icon" id="library-close" aria-label="Close">${icon('close')}</button>
      </div>
      <div class="library-body">
        <p id="library-help">${projects
          ? 'Save a snapshot of this draft and its images. Use Update to save later edits.'
          : 'Reuse a brand name and accent color across templates. Your custom text and links stay as they are.'}</p>
        <form id="library-form" autocomplete="off" novalidate>
          <div class="library-current" id="library-current">
            ${projects ? icon('copy') + escape(templateName(project.id))
              : current ? swatch(current) + '<strong>' + escape(current.brand) + '</strong><code>' + current.accent.toUpperCase() + '</code>'
              : 'In Design, enter a valid accent color and a brand name without braces or angle brackets.'}
          </div>
          ${projects ? '' : `<details id="library-contact">
            <summary>Website and contact details <span>Optional</span></summary>
            <p>Use these details when inserting links or editing text. Applying a profile leaves existing links alone.</p>
            <label>Website<input type="url" id="library-website" maxlength="2048" placeholder="https://example.com"></label>
            <label>Support email<input type="email" id="library-email" maxlength="254" placeholder="help@example.com"></label>
            <label>Mailing address<input type="text" id="library-address" maxlength="300" placeholder="Street, city, postal code, country"></label>
          </details>`}
          <label for="library-name" id="library-label"></label>
          <div class="library-fields">
            <input id="library-name" type="text" maxlength="65" required aria-describedby="library-help"
              placeholder="${projects ? 'Spring announcement' : 'Main brand'}">
            <button type="submit" class="primary" id="library-save">Save new</button>
            <button type="button" id="library-cancel" hidden>Cancel</button>
          </div>
        </form>
        <p id="library-error" role="alert"></p>
        <p id="library-status" role="status">Loading…</p>
        <ul id="library-list" aria-label="Saved ${mode}"></ul>
        <p class="library-note">${icon('desktop')}<span>Only in this browser on this site. Clearing site data removes these saves.${projects ? ' Use Save draft in Send &amp; export for a backup.' : ''}</span></p>
      </div>`;
    const $ = id => dialog.querySelector('#library-' + id);
    const input = $('name'), list = $('list');
    const active = () => dialog.isConnected && dialog.open;
    let rows = [], renaming, busy = false;
    function controls() {
      input.disabled = !projects && !current && !renaming;
      $('save').disabled = busy || input.disabled;
      input.readOnly = busy;
      if (!projects) for (const key of contacts) $(key).readOnly = busy;
      $('cancel').disabled = busy;
      list.inert = busy || Boolean(renaming);
    }
    function edit(row) {
      renaming = row;
      $('label').textContent = projects ? (row ? 'Rename project' : 'Project name') : 'Profile name';
      $('save').textContent = row ? (projects ? 'Rename' : 'Save changes') : 'Save new';
      $('cancel').hidden = !row;
      $('current').hidden = !!row;
      input.value = row ? row.name : '';
      if (!projects) {
        const profile = profileOf(row?.profile);
        for (const key of contacts) $(key).value = profile?.[key] || '';
        $('contact').open = !!row;
      }
      controls();
    }
    function render(items) {
      rows = items.sort((a, b) => b.updated - a.updated);
      list.innerHTML = rows.map((row, i) => {
        const name = escape(row.name), profile = profileOf(row.profile);
        const label = projects ? templateName(row.template) || 'Unknown design'
          : profile ? profile.brand + ' · ' + profile.accent.toUpperCase() : 'Invalid profile';
        const date = new Date(row.updated).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });
        const button = (action, text) => `<button data-library-action="${action}" aria-label="${text} ${name}">${text}</button>`;
        return `<li data-entry="${i}">
          <div class="library-item">
            ${profile ? swatch(profile) : ''}
            <div class="library-summary"><strong>${name}</strong><span>${escape(label)}</span></div>
            ${projects ? button('open', 'Open') : button('apply', 'Apply')}
          </div>
          <div class="library-actions">
            <time>${escape(date)}</time>
            ${button('rename', projects ? 'Rename' : 'Edit details')}
            ${(projects ? row.template === project.id : current) ? button('update', 'Update') : ''}
            ${button('delete', 'Delete')}
          </div>
        </li>`;
      }).join('');
    }

    async function run(action, row) {
      if (busy || !active()) return;
      const error = $('error'), status = $('status');
      const focused = document.activeElement;
      error.textContent = '';
      status.textContent = action === 'list' ? 'Loading…' : '';
      busy = true;
      controls();
      try {
        if (action === 'apply') {
          const profile = profileOf(row.profile);
          if (!profile) { error.textContent = 'This profile is invalid. Update it from Design.'; return; }
          dialog.close();
          onBrand(profile);
          notice('Brand applied. Undo to restore your previous settings.');
          return;
        }
        if (action === 'open') {
          const saved = await store(mode, action, row);
          if (!active()) return;
          if (!saved || saved.id !== row.template || !templateName(saved.id)) {
            error.textContent = 'This project needs a design that is unavailable here.';
            return;
          }
          let next, restored;
          try {
            next = await EmailUI.load(saved.id);
            restored = EmailDelivery.restore(next, saved);
          } catch {
            error.textContent = 'This project could not be opened with the current template. Your draft is unchanged.';
            return;
          }
          if (!active() || !confirm('Open “' + row.name + '”? This replaces the current ' + templateName(saved.id) + ' draft.')) return;
          dialog.close();
          onImport(next, restored);
          return;
        }
        if (action === 'delete' && !confirm('Delete “' + row.name + '” from this browser? This cannot be undone.')) return;
        let next, draft;
        if (['add', 'rename', 'update'].includes(action)) {
          const name = action === 'update' ? row.name : input.value.trim().normalize();
          if (!name || name.length > 65) {
            error.textContent = 'Enter a name between 1 and 65 characters.';
            return;
          }
          next = { ...row, mode, name, key: name.toLowerCase(), updated: Date.now(), revision: (row?.revision || 0) + 1 };
          if (!projects) {
            const fields = Object.fromEntries(contacts.map(key => [key, $(key).value.trim()]));
            const preserve = action === 'update' && !Object.values(fields).some(Boolean);
            next.profile = profileOf(action === 'rename' ? row.profile : current, preserve ? row.profile : fields);
            if (!next.profile) {
              $('contact').open = true;
              error.textContent = 'Use a public HTTPS website, a valid email address and plain text without braces or angle brackets.';
              return;
            }
            if (action === 'update' && !confirm('Update “' + name + '” with the current brand and color? ' +
              (preserve ? 'Saved contact details will stay the same.' : 'This also replaces all saved contact details.'))) return;
          } else if (action !== 'rename') {
            if (action === 'update' && !confirm('Replace “' + name + '” with the current draft and its images?')) return;
            try {
              const { state, message } = EmailDelivery.restore(pack, project);
              draft = EmailDelivery.project(pack, state, message);
            } catch {
              error.textContent = 'This draft is incompatible with the current template. Your saved projects are unchanged.';
              return;
            }
            if (new Blob([JSON.stringify(draft)]).size > EmailDelivery.maxBytes) {
              error.textContent = 'This draft exceeds 16 MiB. Use smaller images before saving.';
              return;
            }
            next.template = draft.id;
          }
        }
        const items = await store(mode, action, row, next, draft);
        if (!active()) return;
        if (action !== 'list') edit();
        render(items);
        if (action === 'list') status.textContent = rows.length ? '' : 'No saved ' + mode + ' yet.';
        else status.textContent = '“' + (next || row).name + '” ' +
          ({ add: 'saved', update: 'updated', delete: 'deleted', rename: projects ? 'renamed' : 'updated' })[action] + '.';
      } catch (e) {
        if (!active()) return;
        if (e.name === 'ConstraintError') error.textContent = 'That name is in use. Choose another or update the saved ' + noun + '.';
        else if (e.name === 'QuotaExceededError') error.textContent = 'Storage is full. Free up space or download a draft instead.';
        else if (e.message === 'conflict') error.textContent = 'This item changed in another tab. Close and reopen this window.';
        else error.textContent = 'Browser storage is unavailable. Allow storage for this site or use Send & export to save a draft file.';
      } finally {
        busy = false;
        controls();
        if (active() && error.textContent) {
          status.textContent = '';
          error.scrollIntoView({ block: 'nearest' });
        }
        if (active() && action !== 'list' && !dialog.contains(document.activeElement)) {
          const target = focused.isConnected ? focused : list.querySelector('button') || $('close');
          target.focus({ preventScroll: true });
        }
      }
    }

    dialog.onclose = () => dialog.remove();
    dialog.oninput = dialog.onchange = event => event.stopPropagation();
    $('close').onclick = () => dialog.close();
    $('cancel').onclick = () => { edit(); $('error').textContent = ''; input.focus(); };
    $('form').onsubmit = event => { event.preventDefault(); run(renaming ? 'rename' : 'add', renaming); };
    list.onclick = event => {
      const button = event.target.closest('[data-library-action]');
      if (!button || busy || renaming) return;
      const action = button.dataset.libraryAction;
      const row = rows[button.closest('[data-entry]').dataset.entry];
      if (action === 'rename') {
        edit(row);
        $('error').textContent = $('status').textContent = '';
        input.focus();
        input.select();
      } else run(action, row);
    };
    root.append(dialog);
    edit();
    dialog.showModal();
    run('list');
  }

  globalThis.EmailLibrary = {
    open, store,
    list: async () => (await store('projects', 'list')).sort((a, b) => b.updated - a.updated),
    read: row => store('projects', 'open', row),
  };
})();
