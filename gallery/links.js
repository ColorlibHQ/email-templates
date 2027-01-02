// Bulk operations work on visible fields only. URLs are never fetched.
// Stage edits outside the draft until review, then apply one history entry.
(() => {
  'use strict';
  const { escape } = EmailCore;
  const empty = url => !url || url === '#';
  const optOut = /unsubscribe|opt[ -]?out|manage\s+(?:email\s+)?subscription|email preferences/i;
  function protectedURL(url) {
    if (/^(mailto|tel):/i.test(url)) return 'Email or phone';
    if (empty(url)) return '';
    // Leave token-bearing and one-time URLs to the individual field editor.
    let decoded;
    try { decoded = decodeURIComponent(url); } catch { return 'Encoded URL'; }
    const privatePath = /(?:^|[/?#&._=-])(?:unsubscribe|opt-?out|reset|password|verify|magic-?link|otp|login|sign-?in|checkout|payment|oauth|auth|token)(?:$|[/?#&._=-])/i;
    const privateParam = /[?#&](?:[\w-]*(?:sig(?:nature)?|token|secret|credential|api[-_]?key)|key|code|policy|expires|hmac|jwt|session(?:id)?|passcode)=/i;
    if (/[{}]/.test(decoded) || privatePath.test(decoded) || privateParam.test(decoded)) return 'Private link';
    return '';
  }

  function collect(pack, state) {
    if (pack.id == null) return [];
    const { link } = EmailCore.actionFields(pack);
    const layout = EmailCore.expand(pack, state);
    const { active } = EmailCore.render(layout, state);
    const fields = new Map(active.map(f => [f.index, f]));
    const rows = [];
    for (const { index, section, type, value } of active) {
      function add(label, url, lock, mark) {
        rows.push({ id: mark ? index + ':' + mark.start : String(index), field: index, section,
          group: layout.sections[section], label: label.trim() || 'Link ' + (index + 1),
          url: empty(url) ? '' : url, mark, lock: lock || protectedURL(url) });
      }
      if (type === 'link') {
        const next = fields.get(index + 1), prev = fields.get(index - 1);
        const label = next?.section === section && ['copy', 'button', 'alt'].includes(next.type) ? next
          : prev?.section === section && prev.type === 'alt' ? prev : fields.get(index + 2);
        const title = label?.section === section && ['copy', 'button', 'alt'].includes(label.type) ? label.value : '';
        const lock = index === link || section === pack.otpSection ? 'Private action'
          : optOut.test(title) || optOut.test(next?.raw || '') ? 'Subscription' : '';
        add(title, value, lock);
      }
      if (state.marks?.[index]) {
        for (const mark of EmailFormat.links(state.marks[index])) {
          const label = value.slice(mark.start, mark.end);
          add(label, mark.href, optOut.test(label) ? 'Subscription' : '', mark);
        }
      }
    }
    // Disambiguate repeated labels and copies with a stable location.
    rows.sort((a, b) => state.order.indexOf(a.section) - state.order.indexOf(b.section));
    const counts = new Map();
    for (const row of rows) {
      const key = row.group + '\n' + row.label;
      const count = (counts.get(key) || 0) + 1;
      counts.set(key, count);
      if (count > 1) row.label += ' · ' + count;
    }
    return rows;
  }

  const valid = value => typeof value === 'string' && /^https?:\/\//i.test(value) &&
    EmailFormat.validURL(value) && !protectedURL(value);
  function savable(value) {
    if (!valid(value) || !/^https:\/\//i.test(value)) return false;
    const { hostname } = new URL(value);
    return /\.[a-z][a-z0-9-]+$/i.test(hostname) && !/\.(localhost|local|internal)$/i.test(hostname);
  }
  function transform(url, operation, fields) {
    if (protectedURL(url)) return url;
    if (operation === 'set') return fields.url;
    if (!url) return url;
    if (operation === 'replace') return fields.find ? url.replaceAll(fields.find, () => fields.with) : url;
    if (operation !== 'utm' || !valid(url)) return url;
    const target = new URL(url);
    for (const key of ['source', 'medium', 'campaign']) {
      if (fields[key]) target.searchParams.set('utm_' + key, fields[key]);
    }
    return target.href;
  }

  function apply(pack, state, edits) {
    const rows = new Map(collect(pack, state).map(row => [row.id, row]));
    const next = { ...state, values: { ...state.values } };
    if (state.marks) next.marks = { ...state.marks };
    for (const [id, url] of edits) {
      const row = rows.get(id);
      if (!row || row.lock || typeof url !== 'string' || (!valid(url) && (row.mark || url !== ''))) {
        throw new Error('Review your selection. Only public web links can be changed here.');
      }
      const { field, mark } = row;
      if (mark) next.marks[field] = EmailFormat.apply(next.marks[field], mark.start, mark.end, 'href', url);
      else next.values[field] = url;
    }
    return next;
  }

  function open({ pack, state, profile, onApply, onLocate }) {
    const root = document.getElementById('bench');
    if (root.querySelector('#link-manager[open]')) return;
    const { icon } = EmailUI;
    const rows = collect(pack, state);
    const edits = new Map();
    const editable = rows.filter(row => !row.lock);
    const groups = new Map();
    for (const row of rows) {
      if (!groups.has(row.section)) groups.set(row.section, []);
      groups.get(row.section).push(row);
    }
    const dialog = document.createElement('dialog');
    dialog.id = 'link-manager';
    dialog.setAttribute('aria-labelledby', 'lm-title');
    const input = (id, label, placeholder = '', max = 2048) => `<label>${label}
      <input id="lm-${id}" autocomplete="off" spellcheck="false" maxlength="${max}" placeholder="${placeholder}"></label>`;
    const count = (n, term = 'link') => n + ' ' + term + (n === 1 ? '' : 's');
    function listRow(row) {
      const { id, label, lock, mark, url } = row;
      const caption = escape(label);
      return `<div class="lm-row">
        <label class="lm-label">${lock ? icon('link') :
          `<input type="checkbox" data-link-select="${id}" aria-label="Select ${caption}">`}
          <span title="${caption}">${caption}</span>${mark ? '<small>Inline</small>' : ''}</label>
        ${lock ? `<small class="lm-lock">${lock} · Protected</small>` :
          `<input type="text" inputmode="url" autocomplete="off" spellcheck="false" maxlength="2048"
            aria-label="URL for ${caption}" data-link-url="${id}" value="${escape(url)}" placeholder="https://…">`}
        <button class="icon" data-link-locate="${row.field}" aria-label="Locate ${caption}" title="Locate in editor">${icon('arrow')}</button>
      </div>`;
    }

    dialog.innerHTML = `<div class="preview-header">
      <div><h2 id="lm-title">Manage links</h2><p class="hint">${count(rows.length)} in visible sections · ${rows.length - editable.length} protected</p></div>
      <button class="icon" id="lm-close" aria-label="Close">${icon('close')}</button>
    </div>
    <div id="lm-edit">
      <div id="lm-links">
        <div class="lm-filters">
          <label><input id="lm-all" type="checkbox">Select all</label>
          <button id="lm-empty">Select empty</button>
          <span id="lm-remaining" class="hint"></span>
        </div>
        <div id="lm-scroll">
          ${rows.length ? [...groups].map(([n, group]) => `<section>
            <h3>${escape(group[0].group)}
              ${group.filter(row => !row.lock).length > 1 ? `<button data-link-group="${n}">Select section</button>` : ''}</h3>
            ${group.map(listRow).join('')}</section>`).join('') :
            '<p class="hint">No visible links yet. Add a button or link some text in the email.</p>'}
          <p class="hint" id="lm-note">Use the arrow to edit a link in context. Private actions, subscription links, email and phone links stay protected here.</p>
        </div>
      </div>
      <div id="lm-tools">
        <h3 id="lm-selected" aria-live="polite"></h3>
        <p class="hint">Choose links together or edit a single URL in its row.</p>
        <label>Bulk action<select id="lm-action"><option value="set">Set destination</option>
          <option value="replace">Find &amp; replace</option><option value="utm">Add UTM parameters</option></select></label>
        <div id="lm-set">
          ${input('url', 'Destination URL', 'https://example.com')}
          <div class="lm-saved" hidden>
            <select id="lm-library" aria-label="Saved destinations"></select>
            <button id="lm-delete" class="icon" title="Forget destination" aria-label="Forget destination">${icon('remove')}</button>
          </div>
          <details id="lm-bookmarks">
            <summary>Save this destination</summary>
            ${input('name', 'Name', 'Support center', 50)}
            <p class="hint">For ${escape(state.brand.trim())} on this browser only. Save public URLs only.</p>
            <button id="lm-store">Save URL</button>
          </details>
          <p class="lm-message" id="lm-storage" role="status"></p>
        </div>
        <div id="lm-replace" hidden>
          ${input('find', 'Find', 'old.example.com')}
          ${input('with', 'Replace with', 'new.example.com')}
          <p class="hint">Matches exact text in selected URLs. Empty links are skipped.</p>
        </div>
        <div id="lm-utm" hidden>
          ${input('source', 'Source', 'newsletter', 120)}
          ${input('medium', 'Medium', 'email', 120)}
          ${input('campaign', 'Campaign', 'spring', 120)}
          <p class="hint">Only filled parameters are set or replaced. Empty links are skipped.</p>
        </div>
        <button id="lm-stage" class="custom">Update selected</button>
        <p id="lm-batch" class="lm-message" role="status"></p>
      </div>
    </div>
    <div id="lm-review" hidden></div>
    <div class="lm-footer">
      <button id="lm-switch"></button>
      <span class="hint" id="lm-count" role="status"></span>
      <button id="lm-cancel">Cancel</button><button class="primary" id="lm-next">Review changes</button>
    </div>`;
    root.append(dialog);
    const $ = id => dialog.querySelector('#lm-' + id);
    const value = id => $(id).value.trim();
    const urlOf = row => edits.get(row.id) ?? row.url;
    const selected = row => row.checkbox.checked;
    const all = $('all'), action = $('action'), next = $('next');
    const buttons = [...dialog.querySelectorAll('[data-link-group]')];
    const compact = matchMedia('(max-width:760px)');
    function stage(row, url) {
      if (url === row.url) edits.delete(row.id);
      else edits.set(row.id, url);
    }
    for (const row of editable) {
      row.checkbox = dialog.querySelector('[data-link-select="' + row.id + '"]');
      row.input = dialog.querySelector('[data-link-url="' + row.id + '"]');
      row.input.oninput = () => {
        stage(row, row.input.value.trim());
        update();
      };
      row.checkbox.onchange = update;
    }
    function update() {
      const size = editable.filter(selected).length;
      const remaining = editable.filter(row => !urlOf(row)).length;
      all.disabled = !editable.length;
      all.checked = size > 0 && size === editable.length;
      all.indeterminate = size > 0 && !all.checked;
      $('remaining').textContent = remaining + ' empty';
      $('empty').disabled = !remaining;
      $('selected').textContent = size + ' selected';
      $('switch').textContent = dialog.classList.contains('lm-tool-mode') ? 'Back to links' : 'Bulk edit (' + size + ')';
      $('stage').disabled = !size;
      $('batch').textContent = '';
      for (const button of buttons) {
        const group = groups.get(Number(button.dataset.linkGroup));
        button.textContent = group.every(r => r.lock || selected(r)) ? 'Deselect section' : 'Select section';
      }
      let invalid = false;
      for (const row of editable) {
        const url = edits.get(row.id);
        const bad = url !== undefined && !valid(url) && (row.mark || url !== '');
        row.input.setAttribute('aria-invalid', String(!!bad));
        row.input.classList.toggle('lm-changed', url !== undefined);
        invalid ||= !!bad;
      }
      $('count').textContent = invalid ? 'Use public web URLs for highlighted links.' : count(edits.size, 'change') + ' pending';
      next.disabled = invalid || !edits.size;
      dialog.classList.toggle('lm-invalid', invalid);
    }
    all.onchange = () => {
      for (const row of editable) row.checkbox.checked = all.checked;
      update();
    };
    $('empty').onclick = () => {
      for (const row of editable) row.checkbox.checked = !urlOf(row);
      update();
    };
    for (const button of buttons) button.onclick = () => {
      const group = groups.get(Number(button.dataset.linkGroup)).filter(row => !row.lock);
      const checked = !group.every(selected);
      for (const row of group) row.checkbox.checked = checked;
      update();
    };
    for (const button of dialog.querySelectorAll('[data-link-locate]')) button.onclick = () => {
      if (edits.size && !confirm('Discard pending changes and go to this field?')) return;
      dialog.close();
      onLocate(Number(button.dataset.linkLocate));
    };

    $('switch').onclick = () => {
      const tools = dialog.classList.toggle('lm-tool-mode');
      update();
      (tools ? action : all).focus();
    };
    action.onchange = () => {
      for (const op of ['set', 'replace', 'utm']) $(op).hidden = action.value !== op;
      $('batch').textContent = '';
    };
    $('stage').onclick = () => {
      const fields = {};
      for (const key of ['url', 'find', 'with', 'source', 'medium', 'campaign']) fields[key] = value(key);
      const op = action.value, status = $('batch');
      const invalid = op === 'utm' ? !(fields.source || fields.medium || fields.campaign)
        : op === 'replace' ? !fields.find : !valid(fields.url);
      if (invalid) {
        status.textContent = op === 'utm' ? 'Enter a UTM parameter.' : op === 'replace' ?
          'Enter the text to find.' : 'Enter a public HTTP or HTTPS URL.';
        return;
      }
      const pending = new Map();
      for (const row of editable.filter(selected)) {
        const url = transform(urlOf(row), op, fields);
        if (url === urlOf(row)) continue;
        if (!valid(url)) {
          status.textContent = 'This would produce an invalid or private link. Check your values.';
          return;
        }
        pending.set(row, url);
      }
      if (!pending.size) { status.textContent = 'No selected links would change.'; return; }
      for (const [row, url] of pending) {
        row.input.value = url;
        stage(row, url);
      }
      if (compact.matches) $('switch').click();
      else update();
      $('batch').textContent = count(pending.size) + ' updated for review.';
    };

    const brand = state.brand.trim().toLowerCase();
    const library = $('library'), storage = $('storage');
    const addressBook = (...args) => EmailLibrary.store('links', ...args);
    let entries;
    function populate(allEntries) {
      entries = allEntries.filter(r => r.brand === brand && typeof r.name === 'string' && savable(r.url));
      if (profile?.brand === state.brand && savable(profile.website)) {
        entries.unshift({ name: 'Brand website', url: profile.website });
      }
      library.closest('.lm-saved').hidden = !entries.length;
      library.replaceChildren(new Option('Saved destinations', ''));
      entries.forEach((entry, i) => library.add(new Option(entry.name, String(i))));
      $('delete').disabled = true;
    }
    function unavailable() {
      storage.textContent = 'Saved destinations unavailable. You can still edit links.';
      $('bookmarks').hidden = library.closest('.lm-saved').hidden = true;
    }
    if (brand) addressBook('list').then(populate).catch(unavailable);
    else $('bookmarks').hidden = true;
    library.onchange = () => {
      const row = entries[library.value];
      if (row) $('url').value = row.url;
      $('delete').disabled = !row?.id;
      storage.textContent = '';
    };
    $('url').oninput = () => {
      library.value = '';
      $('delete').disabled = true;
      storage.textContent = '';
    };
    $('store').onclick = async () => {
      const name = value('name'), url = value('url');
      if (!name || !savable(url)) {
        storage.textContent = 'Enter a name and a public HTTPS URL.';
        return;
      }
      try {
        populate(await addressBook('add', null, { mode: 'links', key: JSON.stringify([brand, name.toLowerCase()]),
          brand, name, url, revision: 1 }));
        $('bookmarks').open = false;
        $('name').value = '';
        library.value = String(entries.findIndex(r => r.id && r.name === name));
        library.onchange();
        storage.textContent = 'Destination saved locally.';
      } catch (e) {
        if (e.name === 'ConstraintError') storage.textContent = 'Give this destination a unique name.';
        else unavailable();
      }
    };
    $('delete').onclick = async () => {
      const row = entries[library.value];
      if (!row?.id || !confirm('Forget this saved URL? Draft links will stay unchanged.')) return;
      try {
        populate(await addressBook('delete', row));
        storage.textContent = 'Saved destination removed.';
      } catch { unavailable(); }
    };

    const review = $('review');
    function showReview(on) {
      review.hidden = !on;
      $('edit').hidden = on;
      $('switch').hidden = on;
      $('title').textContent = on ? 'Review changes' : 'Manage links';
      $('cancel').textContent = on ? 'Back' : 'Cancel';
      next.textContent = on ? 'Apply changes' : 'Review changes';
      if (on) {
        review.innerHTML = '<p class="hint">Apply these changes together. You can undo them in one step.</p>' +
          editable.filter(row => edits.has(row.id)).map(row => `<div class="lm-change">
            <h3>${escape(row.group)} · ${escape(row.label)}</h3>
            <div><small>Before</small>${escape(row.url || 'Empty')}</div>
            <div><small>After</small>${escape(urlOf(row) || 'Empty')}</div>
          </div>`).join('');
        review.scrollTop = 0;
      }
      $('cancel').focus();
    }
    $('close').onclick = () => dialog.close();
    $('cancel').onclick = () => review.hidden ? dialog.close() : showReview(false);
    next.onclick = () => {
      if (review.hidden) return showReview(true);
      const result = apply(pack, state, edits);
      dialog.close();
      onApply(result, edits.size);
    };
    dialog.onclose = () => dialog.remove();
    update();
    dialog.showModal();
  }
  globalThis.EmailLinks = { collect, transform, apply, open };
})();
