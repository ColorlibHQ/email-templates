(() => {
  'use strict';
  const { icon, notice, download, preview, filename } = EmailUI;
  const { escape, valueOf, validURL } = EmailCore;
  const root = document.getElementById('bench');
  const $ = id => root.querySelector('#' + id);
  const sessions = new Map();
  const providerFields = { subject: 'Subject', preheader: 'Preview text', headline: 'Headline', body: 'Body', button: 'Button label', note: 'Security note' };
  const labels = { title: 'Subject', preview: 'Preview text', button: 'Button label', copy: 'Text', link: 'Link URL', alt: 'Alternative text', image: 'Image URL' };
  const schemes = ['#6045e8', '#245dd5', '#11765e', '#d74924', '#a42d64', '#202239'];
  const formats = { preview: 'Preview', html: 'HTML', mjml: 'MJML', text: 'Text' };
  const defaults = () => ({
    brand: 'Northline', accent: '#6045e8', headings: 'sans', destination: 'supabase',
    messages: structuredClone(AccountKit.defaults),
  });

  function open(pack, kit) {
    const id = kit ? 'account' : pack.id;
    const sessionKey = 'colorlib-email-v1-' + id;
    const fresh = () => kit ? defaults() : EmailCore.draft(pack);
    const options = EmailCatalog.map(t => [t.id, t.name + ' · ' + t.purpose]);
    let saved = sessions.get(id);
    if (!saved) {
      try {
        const previous = JSON.parse(sessionStorage.getItem(sessionKey));
        if (previous?.signature === signature()) saved = previous;
      } catch { /* file: storage is optional */ }
    }
    let state = saved?.state || fresh();
    let message = kit && Number.isInteger(saved?.message) && state.messages[saved.message] ? saved.message : 0;
    let mode = 'preview', width = 'desktop', tab = 'design', section = null;
    let activeFrame, pendingScroll = 0, selectedSection = null, output, frameTimer;
    let lastInput, lastTime = 0;
    const undo = [], redo = [];
    function signature() {
      return kit ? 'kit-1' : pack.fields.map(f => f.type[0] + f.section).join('.');
    }
    function historyButtons() {
      $('undo').disabled = !undo.length;
      $('redo').disabled = !redo.length;
    }
    function remember(input = '') {
      if (!input || input !== lastInput || Date.now() - lastTime > 800) {
        undo.push(state);
        if (undo.length > 40) undo.shift();
      }
      lastInput = input;
      lastTime = Date.now();
      redo.length = 0;
      // Preserve previous versions by copying only mutable structures. Uploaded
      // image byte strings remain shared across undo entries.
      state = kit ? structuredClone(state) : {
        ...state, values: { ...state.values }, uploads: { ...state.uploads },
        order: [...state.order], hidden: [...state.hidden],
      };
      historyButtons();
    }
    function persist() {
      sessions.set(id, { state, message });
      try {
        sessionStorage.setItem(sessionKey, JSON.stringify({ signature: signature(), state, message }));
        $('save-state').textContent = 'Draft saved in this tab';
      } catch {
        try { sessionStorage.removeItem(sessionKey); } catch { /* storage disabled */ }
        $('save-state').textContent = 'Download before reloading';
      }
    }

    function button(action, symbol, title, disabled = false) {
      return `<button class="icon" data-action="${action}" title="${title}" aria-label="${title}" ${disabled ? 'disabled' : ''}>${icon(symbol)}</button>`;
    }
    function field(key, label, value, { lines = 0, hint = '', max = 5000, placeholder = '' } = {}) {
      const attrs = `id="field-${key}" maxlength="${max}" data-key="${key}" placeholder="${escape(placeholder)}"`;
      const input = lines
        ? `<textarea ${attrs} rows="${lines}">${escape(value)}</textarea>`
        : `<input ${attrs} type="text" value="${escape(value)}">`;
      return `<label class="field">${escape(label)}${input}${hint ? '<small>' + escape(hint) + '</small>' : ''}</label>`;
    }
    function select(key, title, entries, value) {
      return `<select id="${key}" aria-label="${title}">${entries.map(([v, name]) =>
        `<option value="${v}" ${String(v) === String(value) ? 'selected' : ''}>${escape(name)}</option>`).join('')}</select>`;
    }
    function choice(action, value, name, on) {
      return `<button data-action="${action}" data-value="${value}" aria-pressed="${on}">${name}</button>`;
    }
    root.innerHTML = `
      <div class="bar">
        <a class="icon" href="#gallery" aria-label="Back to templates" title="Back to templates">${icon('back')}</a>
        <div class="picker">${select('pick', 'Choose a template or kit', [['account', 'Account access · 3 emails'], ...options], id)}</div>
        <span class="hint" id="save-state"></span>
        <div class="history">
          <button class="icon" id="undo" data-action="undo" aria-label="Undo" title="Undo">${icon('undo')}</button>
          <button class="icon" id="redo" data-action="redo" aria-label="Redo" title="Redo">${icon('redo')}</button>
          ${button('reset', 'reset', 'Reset draft')}
        </div>
        <button id="delivery-open" data-action="delivery">${icon('send')}Send &amp; export</button>
        <button id="zip" class="primary" data-action="zip">${icon('download')}<span></span></button>
      </div>
      <div class="editor" id="editor">
        <aside class="inspector">
          <div class="panel-top"><h1>Email Workbench</h1><p class="hint">${kit ? 'Brand three account emails together.' : 'Customize the design, content and links.'}</p>
          <div class="tabs" id="tabs"></div></div>
          <div id="panel"></div>
        </aside>
        <div class="canvas">
          <div class="canvas-tools">
            <div class="segments" id="formats">${Object.entries(formats).map(([v, label]) => choice('format', v, label, v === mode)).join('')}</div>
            <div class="segments" id="devices">${choice('width', 'desktop', icon('desktop') + '<span class="sr">Desktop</span>', true)}${choice('width', 'mobile', icon('mobile') + '<span class="sr">Mobile</span>', false)}</div>
            <div id="source-actions" hidden><button data-action="copy">${icon('copy')} Copy</button><button data-action="single">${icon('download')} Save</button></div>
          </div>
          <div id="stage">
            <div class="mail-top"><b id="mail-title"></b><span id="mail-preview"></span></div>
            <iframe title="Edited email preview" id="mail" referrerpolicy="no-referrer" sandbox="allow-same-origin"></iframe>
            <pre id="code" tabindex="0" hidden></pre>
          </div>
          <div class="canvas-bottom"><span id="render-info"></span><button data-action="checks" id="status"></button></div>
        </div>
      </div>
      <button id="jump" data-action="jump">Preview email ${icon('arrow')}</button>`;
    activeFrame = $('mail');
    historyButtons();
    function showEditor() {
      $('editor').classList.remove('show-preview');
      $('jump').innerHTML = 'Preview email ' + icon('arrow');
    }
    function fieldControl(index) {
      const f = pack.fields[index], val = valueOf(pack, state, index);
      const isUrl = f.type === 'link', image = f.type === 'image';
      const original = EmailCore.unescape(f.raw);
      let label = labels[f.type];
      if (isUrl) {
        const next = pack.fields.slice(index + 1, index + 4).find(x => x.section === f.section && ['copy', 'button', 'alt'].includes(x.type));
        if (next) label = 'Link · ' + EmailCore.unescape(next.raw).slice(0, 40);
      }
      const invalid = (isUrl && !validURL(val)) || (image && val !== f.raw && !validURL(val, true));
      const control = field(index, image && f.background ? 'Background URL' : label,
        isUrl && val === '#' || image && val === original ? '' : val, {
          lines: ['copy', 'button', 'preview'].includes(f.type) && original.length > 36 ? Math.min(7, Math.ceil(original.length / 37) + 1) : 0,
          placeholder: image ? original : isUrl ? 'https://…' : '',
          hint: '',
        });
      if (!image) return control;
      const uploaded = state.uploads[index];
      const data = uploaded ? uploaded.data : pack.assets[f.raw];
      const mime = uploaded?.type || (f.raw.endsWith('.png') ? 'image/png' : 'image/jpeg');
      const src = uploaded || val === original || invalid ? 'data:' + mime + ';base64,' + data : escape(val);
      return `<div class="asset">${control}<div class="file-row"><img alt="" referrerpolicy="no-referrer" src="${src}"><label class="pick-file">Replace image<input class="sr" type="file" accept="image/png,image/jpeg,image/gif,image/webp" data-upload="${index}"></label>
          ${uploaded || val !== original ? `<button data-action="original" data-value="${index}">Restore</button>` : ''}
        </div></div>`;
    }
    function presetControl() {
      const { label, options, hint } = pack.presets;
      const index = EmailCore.presetIndex(pack, state);
      return `<hr><label class="field">${escape(label)}
        <select id="preset">
          <option value="-1" disabled ${index === -1 ? 'selected' : ''}>Custom</option>
          ${options.map((name, i) => `<option value="${i}" ${index === i ? 'selected' : ''}>${escape(name)}</option>`).join('')}
        </select>
      </label><p class="hint">${escape(hint)}</p>`;
    }
    function designPanel() {
      return `<h2>${kit ? 'Shared brand' : 'Brand'}</h2>
        ${field('brand', 'Brand name', state.brand, { max: 65 })}
        <div class="field">Accent color
          <div class="swatches">
            ${[...new Set([kit ? '#6045e8' : pack.accent, ...schemes])].map(c =>
              `<button data-action="color" data-value="${c}" style="background:${c}" aria-label="Use ${c}" aria-pressed="${c === state.accent}"></button>`).join('')}
          </div>
          <div class="color-value"><input id="accent" type="color" data-key="accent" aria-label="Custom accent color" value="${state.accent}"><input type="text" maxlength="7" id="hex" aria-label="Hex color" value="${state.accent.toUpperCase()}"></div>
        </div>
        ${pack.presets ? presetControl() : ''}
        ${kit ? `<label class="field">Heading style${select('headings', 'Heading style', [['sans', 'Modern sans'], ['serif', 'Editorial serif']], state.headings)}</label>
          <hr><h2>Export destination</h2>
          <label class="field">Provider${select('destination', 'Provider', [['supabase', 'Supabase Auth'], ['postmark', 'Postmark Templates'], ['cloudflare', 'Cloudflare Workers']], state.destination)}</label>
          <code>${AccountKit.providers[state.destination].tag}</code><p class="hint">${AccountKit.providers[state.destination].guide} <a href="${AccountKit.providers[state.destination].doc}" target="_blank" rel="noopener noreferrer">Setup guide ↗</a></p>`
          : `<hr><h2>Inbox details</h2>${fieldControl(0)}${fieldControl(1)}
             <p class="hint">${pack.guide ? escape(pack.guide) : 'The subject and preview text appear above the email. Set the subject in your sending tool too.'}</p>`}
        ${pack.otpSection != null ? `<hr><h2>Verification code</h2>
          <code>${EmailCore.otpTag}</code>
          <p class="hint">Previews and tests use a sample. Your app supplies six digits when sending. Match the expiry text to your sign-in settings. The ZIP includes Supabase and Postmark formats.</p>` : ''}
        <hr><button class="next" data-action="next">${kit ? 'Edit messages' : 'Edit sections'} ${icon('arrow')}</button>`;
    }
    function sectionsPanel() {
      if (kit) {
        return `<h2>Messages</h2>${select('message', 'Choose an email', state.messages.map((m, n) => [n, m.name]), message)}
          <p class="hint">Insert [brand] wherever the brand name should appear. Your provider fills in the button URL.</p>` +
          Object.entries(providerFields).map(([k, label]) => field(k, label, state.messages[message][k], {
            lines: ['note', 'body'].includes(k) ? 4 : 0, max: k === 'button' ? 45 : 800,
          })).join('');
      }
      if (section !== null) {
        const controls = pack.fields.flatMap((f, index) => f.section === section ? [fieldControl(index)] : []);
        return `<button class="back-link" data-action="list">${icon('back')} All sections</button>
          <h2>${escape(pack.sections[section])}</h2>` +
          (controls.join('') || '<p class="hint">This is a decorative section. Use the section list to move or hide it.</p>');
      }
      return `<h2>Sections</h2><p class="hint">Select a section to edit its contents. Move or hide sections using the controls.</p>` +
        state.order.map((n, pos) => {
          const hidden = state.hidden.includes(n);
          return `<div class="block ${hidden ? 'off' : ''}" data-section="${n}">
            <button data-action="section" ${hidden ? 'disabled' : ''}>${escape(pack.sections[n])}</button>
            ${button('up', 'up', 'Move up', pos === 0)}
            ${button('down', 'down', 'Move down', pos === state.order.length - 1)}
            ${button('toggle', hidden ? 'hide' : 'eye', hidden ? 'Show section' : 'Hide section', n === pack.otpSection || (!hidden && state.hidden.length === state.order.length - 1))}
          </div>`;
        }).join('');
    }
    function issues(delivery = false) {
      const problems = [];
      if (!state.brand.trim()) problems.push('Enter a brand name.');
      if (kit) {
        if (/[{}]/.test(state.brand)) problems.push('Remove braces from the brand name.');
        for (const msg of state.messages) {
          if (Object.keys(providerFields).some(key => !msg[key].trim() || /[{}]/.test(msg[key]))) {
            problems.push(msg.name + ' needs complete fields without braces.');
          }
        }
      } else {
        const links = output.active.filter(f => f.type === 'link');
        const incomplete = links.filter(f => f.value === '#' || !f.value);
        const invalid = output.active.filter(f => f.type === 'link' && !validURL(f.value) ||
          f.type === 'image' && f.value !== f.raw && !validURL(f.value, true));
        if (!output.subject.trim()) problems.push('Add a subject.');
        if (incomplete.length) problems.push(incomplete.length + ' unfinished link' + (incomplete.length === 1 ? '' : 's') + '.');
        if (invalid.length) problems.push(invalid.length + ' invalid URL(s). Exports use the original destination.');
        if (output.images.size && !delivery) problems.push('Host local images before sending or import them with your provider.');
        if (output.active.some(f => (f.type === 'copy' || f.type === 'link') && /Duden|lorem ipsum|consonantia|blind texts|strata\.app\/reset|@example\.com|203 Fake St|548 Market St/i.test(f.value))) problems.push('Replace the sample copy or contact details.');
        if (pack.otpSection != null && !EmailCore.validOTP(output)) problems.push(EmailCore.otpError);
        if (pack.fields.some(f => /unsubscribe/i.test(f.raw)) && !output.active.some(f => /unsubscribe/i.test(f.value))) {
          problems.push('Check the missing unsubscribe link.');
        }
      }
      if (new Blob([output.html]).size > 85000) problems.push('Large HTML. Check for clipping after import.');
      return problems;
    }
    function checksPanel() {
      const links = kit ? [] : output.active.filter(f => f.type === 'link');
      return `<h2>Before sending</h2><div id="checks-list"></div>
        <p class="hint">${kit ? 'Test the authentication flow with a staging account.' : 'You can download a draft at any time. Replace demo images, contact details and placeholders. Configure unsubscribe links with your provider.'} Verify the result in real inboxes.</p>
        ${links.length ? '<hr><h2>Links</h2><p class="hint">Use http, https, mailto or tel destinations. Blank links export as #.</p>' : ''}
        ${links.map(f => fieldControl(f.index)).join('')}`;
    }

    function panel(reset = true) {
      const scroll = $('panel').scrollTop;
      $('tabs').innerHTML = [['design', 'Design'], ['sections', kit ? 'Messages' : 'Sections'], ['checks', 'Checks']]
        .map(([v, label]) => choice('tab', v, label, tab === v)).join('');
      $('panel').innerHTML = tab === 'design' ? designPanel() : tab === 'sections' ? sectionsPanel() : checksPanel();
      $('panel').scrollTop = reset ? 0 : scroll;
      if (tab === 'checks') checkStatus();
    }
    function checkStatus() {
      const list = issues();
      if ($('preset')) $('preset').value = String(EmailCore.presetIndex(pack, state));
      const label = !kit ? 'Download ZIP' : state.destination === 'cloudflare' ? 'Download Worker' : 'Download kit';
      $('zip').setAttribute('aria-label', label);
      $('zip').title = label;
      $('zip').querySelector('span').textContent = label;
      $('zip').disabled = kit ? list.length > 0 : pack.otpSection != null && !EmailCore.validOTP(output);
      for (const button of $('source-actions').querySelectorAll('button')) button.disabled = $('zip').disabled;
      $('status').classList.toggle('warn', !!list.length);
      $('status').textContent = list.length ? list.length + ' to review' : 'Checks passed';
      if ($('checks-list')) {
        $('checks-list').innerHTML = list.length ? '<ul>' + list.map(v => '<li>' + escape(v) + '</li>').join('') + '</ul>' :
          '<p class="ok">Local checks passed</p>';
      }
    }
    function scrollFrame() {
      const doc = activeFrame.contentDocument;
      const block = doc?.querySelector('[data-section="' + selectedSection + '"]');
      if (block) {
        activeFrame.contentWindow.scrollTo(0, block.offsetTop);
        selectedSection = null;
      } else activeFrame.contentWindow?.scrollTo(0, pendingScroll);
      if (kit || !doc) return;
      doc.addEventListener('click', event => {
        const target = event.target.closest('[data-section]');
        if (!target) return;
        event.preventDefault();
        section = +target.dataset.section;
        tab = 'sections';
        showEditor();
        panel();
      });
    }
    activeFrame.onload = scrollFrame;

    function display(debounce = false) {
      output = kit ? AccountKit.render(state.messages[message], state, pack) : EmailCore.render(pack, state);
      const viewing = mode === 'preview';
      $('stage').classList.toggle('source', !viewing);
      $('devices').hidden = !viewing;
      $('source-actions').hidden = viewing;
      $('code').hidden = viewing;
      $('mail-title').textContent = output.subject;
      $('mail-preview').textContent = output.preheader;
      $('stage').classList.toggle('phone', width === 'mobile' && viewing);
      $('render-info').textContent = (new Blob([output.html]).size / 1000).toFixed(1) + ' kB HTML · ' +
        (kit ? state.messages[message].name : viewing ? 'Click a section to edit' : 'Source');
      checkStatus();
      clearTimeout(frameTimer);
      if (!viewing) {
        $('code').textContent = output[mode];
        return;
      }
      frameTimer = setTimeout(() => {
        if (!activeFrame.isConnected) return;
        pendingScroll = activeFrame.contentWindow?.scrollY || 0;
        const html = kit ? output.html : EmailCore.render(pack, state, true).html;
        activeFrame.srcdoc = preview(html, pack, state.uploads).replace('</head>', '<style>[data-section]{cursor:pointer}[data-section]:hover{outline:2px solid #947df4;outline-offset:-2px}</style></head>');
      }, debounce ? 130 : 0);
    }
    function changed(rebuild = false, debounce = false) {
      persist();
      display(debounce);
      if (rebuild) panel(false);
    }
    function swatches() {
      $('accent').value = state.accent;
      $('hex').value = state.accent.toUpperCase();
      $('hex').removeAttribute('aria-invalid');
      root.querySelectorAll('.swatches button').forEach(b => b.setAttribute('aria-pressed', b.dataset.value === state.accent));
    }
    function textChange(target) {
      const key = target.dataset.key;
      if (!key && target.id !== 'hex') return;
      let value = target.value;
      if (target.id === 'hex') {
        if (!/^#?[\da-f]{6}$/i.test(value)) { target.setAttribute('aria-invalid', 'true'); return; }
        value = '#' + value.replace('#', '').toLowerCase();
      }
      remember(key || 'hex');
      if (key === 'brand') {
        state.brand = value;
        if (!kit) for (const index of [0, 1]) {
          const input = $('field-' + index);
          if (input) input.value = valueOf(pack, state, index);
        }
      } else if (key === 'accent' || target.id === 'hex') {
        state.accent = value;
        swatches();
      } else if (kit) state.messages[message][key] = value;
      else {
        const f = pack.fields[key];
        if (f.type === 'image') {
          delete state.uploads[key];
          value = value.trim() || f.raw;
        }
        if (f.type === 'link') value = value.trim();
        state.values[key] = value;
        if (f.type === 'link' || f.type === 'image') {
          const ok = value === f.raw || validURL(value, f.type === 'image');
          target.setAttribute('aria-invalid', !ok);
          target.setCustomValidity(ok ? '' : 'Enter a valid URL.');
        }
      }
      changed(false, true);
    }
    async function upload(target) {
      const file = target.files[0];
      if (!file) return;
      const ext = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/gif': 'gif', 'image/webp': 'webp' }[file.type];
      if (!ext || file.size > 4 * 1024 * 1024) return notice('Choose a JPG, PNG, GIF or WebP under 4 MB.');
      const reader = new FileReader();
      reader.onload = () => {
        if (!target.isConnected) return;
        const index = target.dataset.upload;
        remember();
        delete state.values[index];
        state.uploads[index] = { path: 'images/custom-' + index + '.' + ext, type: file.type, data: reader.result.split(',')[1] };
        changed(true);
      };
      reader.onerror = () => notice('This image could not be opened.');
      reader.readAsDataURL(file);
    }
    function delivery() {
      EmailSend.open({
        pack, project: EmailDelivery.project(pack, state, message), subject: output.subject, issues: issues(true), imageCount: output.images?.size,
        onImages(images) {
          const hosted = new Map(images.map(({ path, url }) => [path, url]));
          const replacements = output.active.filter(f => f.type === 'image').map(f => {
            const path = state.uploads[f.index]?.path ?? f.value;
            return [f.index, hosted.get(path)];
          }).filter(([, url]) => url && validURL(url, true));
          if (!replacements.length) return notice('No matching images.');
          remember();
          for (const [index, url] of replacements) {
            state.values[index] = url;
            delete state.uploads[index];
          }
          changed(true);
          notice('Hosted images applied. Undo to restore local files.');
        },
        onImport(next, saved) {
          const key = next.id ?? 'account';
          sessions.set(key, saved);
          if (key === id) {
            open(pack, kit);
          } else {
            location.hash = key === 'account' ? 'workbench' : 'edit/' + key;
          }
        },
      });
    }
    function zip() {
      if (kit && state.destination === 'cloudflare') {
        try { EmailSend.exportWorker(pack, EmailDelivery.project(pack, state)); }
        catch (error) { notice(error.message); }
        return;
      }
      const files = kit ? AccountKit.files(state.messages, state, pack) : EmailCore.files(pack, state, EmailPacks.common);
      files['LICENSE-MIT'] = EmailPacks.common.license;
      const name = kit ? 'account-kit-' + state.destination : filename(id) + '-custom';
      download(name + '.zip', EmailZip.create(files));
      notice(issues().length ? 'Draft ZIP ready. See Checks before sending.' : 'Your ZIP is ready.');
    }
    async function copy() {
      try {
        await navigator.clipboard.writeText(output[mode]);
        notice('Copied to clipboard');
      } catch {
        const range = document.createRange();
        range.selectNodeContents($('code'));
        getSelection().removeAllRanges();
        getSelection().addRange(range);
        notice('Source selected. Press ⌘C or Ctrl+C.');
      }
    }
    root.oninput = event => textChange(event.target);
    root.onchange = event => {
      const target = event.target;
      const value = target.value;
      if (target.dataset.upload) upload(target);
      else if (target.id === 'preset') {
        if (EmailCore.presetIndex(pack, state) === -1 &&
            !confirm('Replace your custom status copy with this sample? Your brand, links and layout will stay the same.')) {
          target.value = '-1';
          return;
        }
        remember();
        state = EmailCore.withPreset(pack, state, Number(value));
        changed(true);
        $('preset').focus({ preventScroll: true });
      } else if (target.id === 'pick') location.hash = value === 'account' ? 'workbench' : 'edit/' + value;
      else if (target.id === 'message') { message = Number(value); persist(); lastInput = ''; display(); panel(); }
      else if (['destination', 'headings'].includes(target.id)) {
        remember(); state[target.id] = value; changed(true);
      } else if (target.id === 'hex') swatches();
      else if (!kit && pack.fields[target.dataset.key]?.type === 'image') {
        const original = pack.fields[target.dataset.key].raw;
        const thumb = target.closest('.asset').querySelector('img');
        if (validURL(value, true)) thumb.src = value;
        else thumb.src = 'data:image/' + (original.endsWith('.png') ? 'png' : 'jpeg') + ';base64,' + pack.assets[original];
      }
    };

    root.onclick = event => {
      const b = event.target.closest('[data-action]');
      if (!b) return;
      const { action, value } = b.dataset;
      const n = Number(b.closest('[data-section]')?.dataset.section);
      if (action === 'delivery') delivery();
      if (action === 'zip') zip();
      if (action === 'copy') copy();
      if (action === 'single') download((kit ? output.key : filename(id)) + '.' + (mode === 'text' ? 'txt' : mode), output[mode]);
      if (action === 'jump') {
        const on = $('editor').classList.toggle('show-preview');
        b.innerHTML = on ? icon('back') + ' Edit email' : 'Preview email ' + icon('arrow');
      }
      if (['tab', 'next', 'checks', 'list', 'section'].includes(action)) {
        section = action === 'section' ? n : null;
        tab = action === 'checks' ? 'checks' : action === 'tab' ? value : 'sections';
        showEditor();
        panel();
        if (section !== null) {
          if (mode !== 'preview') $('formats').querySelector('[data-value="preview"]').click();
          selectedSection = section;
          const el = activeFrame.contentDocument?.querySelector('[data-section="' + n + '"]');
          if (el) { activeFrame.contentWindow.scrollTo(0, el.offsetTop); selectedSection = null; }
        }
      }
      if (['format', 'width'].includes(action)) {
        if (action === 'format') mode = value;
        else width = value;
        b.parentNode.querySelectorAll('button').forEach(other => other.setAttribute('aria-pressed', other === b));
        display();
      }
      if (action === 'color') {
        remember(); state.accent = value; swatches(); changed();
      }
      if (action === 'original') {
        remember(); delete state.uploads[value]; delete state.values[value]; changed(true);
      }
      if (['toggle', 'up', 'down'].includes(action)) {
        remember();
        if (action === 'toggle') {
          if (state.hidden.includes(n)) state.hidden.splice(state.hidden.indexOf(n), 1);
          else state.hidden.push(n);
        } else {
          const pos = state.order.indexOf(n);
          state.order.splice(pos, 1);
          state.order.splice(pos + (action === 'up' ? -1 : 1), 0, n);
        }
        selectedSection = n;
        changed(true);
        root.querySelector('[data-section="' + n + '"] [data-action="' + action + '"]')?.focus({ preventScroll: true });
      }
      if (action === 'reset' && confirm('Restore the original design and content?')) {
        remember(); state = fresh(); section = null; message = 0; changed(true);
      }
      if (action === 'undo' || action === 'redo') {
        const [from, to] = action === 'undo' ? [undo, redo] : [redo, undo];
        if (from.length) {
          to.push(state);
          state = from.pop();
          lastInput = '';
          changed(true);
          historyButtons();
        }
      }
    };
    display();
    panel();
    persist();
  }

  function close() {
    root.replaceChildren();
    root.onclick = root.oninput = root.onchange = null;
  }
  globalThis.EmailWorkbench = { open, close };
})();
