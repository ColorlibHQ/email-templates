(() => {
  'use strict';
  const { icon, notice, download, preview, filename } = EmailUI;
  const { escape, valueOf, validURL } = EmailCore;
  const root = document.getElementById('bench');
  const $ = id => root.querySelector('#' + id);
  const sessions = new Map();
  const wide = matchMedia('(min-width: 1180px)');
  const providerFields = { subject: 'Subject', preheader: 'Preview text', headline: 'Headline', body: 'Body', button: 'Button label', note: 'Security note' };
  const labels = { title: 'Subject', preview: 'Preview text', button: 'Button label', copy: 'Text', link: 'Link URL', alt: 'Alternative text', image: 'Image URL' };
  const schemes = ['#6045e8', '#245dd5', '#11765e', '#d74924', '#a42d64', '#202239'];
  const formats = { preview: 'Preview', html: 'HTML', mjml: 'MJML', text: 'Text' };
  const defaults = () => ({
    brand: 'Northline', accent: '#6045e8', headings: 'sans', destination: 'supabase',
    messages: structuredClone(AccountKit.defaults),
  });

  let generation = 0;
  async function open(pack, kit) {
    const current = ++generation;
    const blank = pack.id === 'blank';
    const fixed = n => blank && n === 0;
    const lastMovable = () => state.order.length - (blank ? 2 : 1);
    const id = kit ? 'account' : pack.id;
    const fresh = () => kit ? defaults() : EmailCore.draft(pack);
    const options = EmailCatalog.map(t => [t.id, t.name + ' · ' + t.purpose]);
    const saved = sessions.get(id) || await EmailRecovery.resume(pack, () => current === generation);
    if (current !== generation) return;
    EmailInline.close();
    let state = saved?.state || fresh();
    let layout, marked, profile, dragging, styleSection, paletteOpen = false;
    const split = () => !kit && wide.matches;
    let message = kit && Number.isInteger(saved?.message) && state.messages[saved.message] ? saved.message : 0;
    let mode = 'preview', width = 'desktop', tab = 'design', section = null;
    let activeFrame, pendingScroll = 0, selectedSection = null, output, frameTimer;
    let lastInput, lastTime = 0;
    let reviewTarget = kit ? EmailChecks.accountTarget(state) : 'source', reviewOperation = 'template';
    let design = [], report, previousActions;
    const undo = [], redo = [];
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
    function setText(key, value) {
      const marks = state.marks?.[key];
      if (marks) state = EmailFormat.set(state, key, EmailFormat.rebase(marks, valueOf(layout, state, key), value));
      state.values[key] = value;
    }
    function persist() {
      sessions.set(id, { state, message });
      EmailRecovery.save(pack, state, message, fresh);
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
        <div class="picker">${select('pick', 'Choose a template or kit', [['blank', 'Blank email'], ['account', 'Account access · 3 emails'], ...options], id)}</div>
        <span class="hint" id="save-state" role="status"></span>
        ${kit ? '' : `<button id="links-open" data-action="links" title="Manage links" aria-label="Manage links">${icon('link')}<span>Links</span></button>`}
        <button id="projects" data-action="projects" aria-label="Projects" title="Saved projects">${icon('folder')}<span>Projects</span></button>
        <div class="history">
          <button class="icon" id="undo" data-action="undo" aria-label="Undo" title="Undo">${icon('undo')}</button>
          <button class="icon" id="redo" data-action="redo" aria-label="Redo" title="Redo">${icon('redo')}</button>
          ${button('reset', 'reset', 'Reset draft')}
        </div>
        <button id="delivery-open" data-action="delivery">${icon('send')}Send &amp; export</button>
        <button id="zip" class="primary" data-action="zip">${icon('download')}<span></span></button>
      </div>
      <div class="editor ${kit ? 'account' : 'template'}" id="editor">
        <aside id="outline" aria-label="Email sections" hidden></aside>
        <aside class="inspector">
          <div class="panel-top"><h1>Email Workbench</h1><p class="hint">${kit ? 'Brand three account emails together.' : 'Edit text in the preview or choose a section.'}</p>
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
            <div class="mail-top"><button id="mail-title" data-action="inbox" data-value="${kit ? 'subject' : '0'}" title="Edit subject"></button><button id="mail-preview" data-action="inbox" data-value="${kit ? 'preheader' : '1'}" title="Edit preview text"></button></div>
            ${blank ? `<div id="canvas-start" hidden>
              <h2>Start with a block</h2>
              <p>Build your email one section at a time.</p>
              <button data-action="choose" class="primary">${icon('plus')} Add your first block</button>
            </div>` : ''}
            <iframe title="Edited email preview" id="mail" referrerpolicy="no-referrer" sandbox="allow-same-origin"></iframe>
            <pre id="code" tabindex="0" hidden></pre>
          </div>
          <div class="canvas-bottom">
            <span id="render-info"></span>
            <div id="canvas-actions" role="group" aria-label="Selected section" hidden></div>
            <button data-action="checks" id="status"></button>
          </div>
        </div>
      </div>
      <button id="jump" data-action="jump">Preview email ${icon('arrow')}</button>`;
    activeFrame = $('mail');
    const previews = EmailPreviews.mount(root, () => { display(); panel(false); });
    function updateLayout() {
      layout = kit ? pack : EmailCore.expand(pack, state);
      marked = EmailInline.annotate(layout, kit);
    }
    updateLayout();
    historyButtons();
    function showEditor() {
      $('editor').classList.remove('show-preview');
      $('jump').innerHTML = 'Preview email ' + icon('arrow');
    }
    function fieldControl(index) {
      const f = layout.fields[index], val = valueOf(layout, state, index);
      if (f.inactive) return '';
      const isUrl = f.type === 'link', image = f.type === 'image';
      const original = EmailCore.unescape(f.raw);
      let label = labels[f.type];
      if (f.type === 'copy') {
        const source = layout.mjml[f.section + 1].split('WB_FIELD_' + index + '_END')[0];
        const tag = source.match(/<([a-z0-9-]+)\b[^>]*>\s*$/i)?.[1];
        if (tag === 'a') label = 'Link label';
        else if (f.branded && original === pack.brand) label = 'Brand text';
        else if (/^h[1-6]$/.test(tag)) label = 'Heading';
        else if (tag === 'strong') label = 'Emphasis';
        else if (tag === 'p' || original.length > 70) label = 'Body text';
        else if (tag === 'td' || tag === 'th') label = 'Table text';
      }
      const source = EmailStyles.source(pack, state, f.section);
      if (source === 'links') {
        const number = 1 + layout.fields.slice(0, index).filter(item => item.section === f.section && item.type === 'copy').length;
        label = 'Link ' + number + (isUrl ? ' URL' : ' label');
      }
      if (isUrl && !EmailCore.portable(source)) {
        const next = layout.fields.slice(index + 1, index + 4).find(x => x.section === f.section && ['copy', 'button', 'alt'].includes(x.type));
        if (next) label = 'Link · ' + EmailCore.unescape(next.raw).slice(0, 40);
      }
      const invalid = (isUrl && !validURL(val)) || (image && val !== f.raw && !validURL(val, true));
      const control = field(index, image && f.background ? 'Background URL' : label,
        isUrl && val === '#' || image && val === original ? '' : val, {
          lines: ['copy', 'button', 'preview'].includes(f.type) && (original.length > 36 || val.includes('\n')) ?
            Math.min(7, Math.ceil(original.length / 37) + 1) : 0,
          placeholder: image ? original : isUrl ? 'https://…' : blank && index < 2 ? ['Your subject line', 'Add preview text'][index] : '',
          hint: f.type === 'alt' ? 'Leave empty only for decorative images.' : '',
        });
      if (!image) return control + profileOptions(index, f);
      const uploaded = state.uploads[index];
      const data = uploaded ? uploaded.data : EmailCore.asset(pack, f.raw);
      const mime = uploaded?.type || (f.raw.endsWith('.png') ? 'image/png' : 'image/jpeg');
      const src = uploaded || val === original || invalid ? 'data:' + mime + ';base64,' + data : escape(val);
      const thumb = previews.options.imagesOff ? '<span class="thumb-off">Images off</span>'
        : '<img alt="" referrerpolicy="no-referrer" src="' + src + '">';
      return `<div class="asset">${control}<div class="file-row">${thumb}<label class="pick-file">Replace image<input class="sr" type="file" accept="image/png,image/jpeg,image/gif,image/webp" data-upload="${index}"></label>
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
    function narrowAdd() {
      return !kit && !split() ? `<button data-action="add" class="narrow-add" ${limit() ? 'disabled' : ''}>${icon('plus')} Add block</button>` : '';
    }
    function designPanel() {
      return narrowAdd() + `<div class="panel-heading"><h2>${kit ? 'Shared brand' : 'Brand'}</h2>
        <button id="brands" data-action="brands">${icon('edit')} Brand profiles</button></div>
        ${field('brand', 'Brand name', state.brand, { max: 65 })}
        <div class="field">Accent color
          <div class="swatches">
            ${[...new Set([kit ? '#6045e8' : pack.accent, ...schemes])].map(c =>
              `<button data-action="color" data-value="${c}" style="background:${c}" aria-label="Use ${c}" aria-pressed="${c === state.accent}"></button>`).join('')}
          </div>
          <div class="color-value"><input id="accent" type="color" data-key="accent" aria-label="Custom accent color" value="${state.accent}"><input type="text" maxlength="7" id="hex" aria-label="Hex color" value="${state.accent.toUpperCase()}"></div>
        </div>
        ${kit ? '' : EmailInspector.palette(EmailStyles.palette(pack), state.palette || {}, paletteOpen)}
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
    function contrastContext() {
      return { type: EmailStyles.source(pack, state, section), overrides: state.styles?.[section], state, pack };
    }
    function sectionsPanel() {
      if (kit) {
        return `<h2>Messages</h2>${select('message', 'Choose an email', state.messages.map((m, n) => [n, m.name]), message)}
          <p class="hint">Insert [brand] wherever the brand name should appear. Your provider fills in the button URL.</p>` +
          Object.entries(providerFields).map(([k, label]) => field(k, label, state.messages[message][k], {
            lines: ['note', 'body'].includes(k) ? 4 : 0, max: k === 'button' ? 45 : 800,
          })).join('');
      }
      if (section === null) return outline();
      const controls = layout.fields.flatMap((f, index) => f.section === section ? [fieldControl(index)] : []);
      const type = EmailStyles.source(pack, state, section);
      let content = controls.join('') || '<p class="hint">Move or hide this decorative section from the section list.</p>';
      if (EmailCore.portable(type)) {
        const overrides = state.styles?.[section];
        const style = EmailStyles.effective(type, overrides, state.accent);
        if (style.reversed) controls.push(...controls.splice(0, 6));
        content = EmailInspector.panel(type, style, controls, EmailStyles.appearance(overrides),
          styleSection === section || !controls.length, contrastContext());
      }
      const copy = section >= pack.sections.length;
      const repeat = copy || EmailCore.repeatable(pack, section);
      return `<button class="back-link" data-action="list">${icon('back')} All sections</button>
        <h2>${escape(sectionName(section))}</h2>
        <div class="section-tools">
          ${repeat ? `<button data-action="duplicate" ${limit() ? 'disabled' : ''}>${icon('copy')} Duplicate</button>` : ''}
          ${button('move-up', 'up', 'Move section up', fixed(section) || state.order[0] === section)}
          ${button('move-down', 'down', 'Move section down', state.order.indexOf(section) >= lastMovable())}
          ${copy ? button('remove', 'remove', 'Remove this copy') : ''}
        </div>
        ${repeat ? `<button data-action="save-block" class="keep-block">${icon('folder')} Save block</button>` : ''}
        ${fixed(section) ? '<p class="hint">The footer stays at the end. Update your address and unsubscribe details before sending.</p>' : ''}
        ${content}` + narrowAdd();
    }
    function changeStyle(key, value) {
      const next = key === 'reset' ? EmailStyles.reset(pack, state, section)
        : key === 'swap' ? EmailStyles.swap(pack, state, section)
        : EmailStyles.update(pack, state, section, key === 'contrast' ? value : { [key]: value });
      const redraw = ['reset', 'swap', 'left', 'right', 'contrast'].includes(key);
      const continuous = !redraw && !['align', 'ratio', 'font'].includes(key);
      remember(continuous ? 'style-' + section + '-' + key : '');
      state = next;
      updateLayout();
      changed(false, continuous);
      if (redraw) panel(false);
      return EmailStyles.appearance(state.styles?.[section]);
    }
    function limit() {
      return (state.copies?.length || 0) >= EmailCore.limit(pack);
    }
    function sectionName(n) {
      const copy = n - pack.sections.length;
      if (copy < 0) return layout.sections[n];
      const id = state.copies[copy];
      const number = state.copies.slice(0, copy + 1).filter(k => k === id).length + (EmailCore.portable(id) ? 0 : 1);
      if (number === 1) return layout.sections[n];
      return layout.sections[n] + ' · ' + number;
    }
    function outline() {
      return `<div class="panel-heading"><h2>Sections <small>${state.order.length - state.hidden.length}</small></h2>
        <button data-action="add" ${limit() ? 'disabled' : ''}>${icon('plus')} Add block</button></div>
        <p class="hint">${limit() ? 'Remove a block to add another.' : 'Drag to reorder or use the arrows.'}</p>` +
        state.order.map((n, pos) => {
          const hidden = state.hidden.includes(n);
          return `<div class="block ${hidden ? 'off' : ''} ${section === n ? 'selected' : ''}" data-section="${n}" draggable="${!fixed(n)}">
            <span class="grip" aria-hidden="true">${fixed(n) ? '' : icon('grip')}</span>
            <button data-action="section" ${hidden ? 'disabled' : ''}>${escape(sectionName(n))}</button>
            ${button('up', 'up', 'Move up', fixed(n) || pos === 0)}
            ${button('down', 'down', 'Move down', pos >= lastMovable())}
            ${button('toggle', hidden ? 'hide' : 'eye', hidden ? 'Show section' : 'Hide section', fixed(n) || n === pack.otpSection || (!hidden && state.hidden.length === state.order.length - 1))}
          </div>`;
        }).join('');
    }
    function chooseBlock() {
      if (limit()) return;
      EmailBlocks.choose(pack,
        source => {
          let next = EmailCore.insert(pack, state, source, section);
          if (EmailCore.portable(source)) {
            const colors = EmailContrast.defaults(source, next, pack);
            next = EmailStyles.update(pack, next, layout.sections.length, colors);
          }
          addSection(next);
        },
        block => addSection(EmailBlocks.apply(pack, state, block, section)));
    }
    function addSection(next, fresh = true) {
      const newId = layout.sections.length;
      remember();
      state = next;
      selectedSection = section = newId;
      tab = 'sections';
      showEditor();
      changed(true);
      panel();
      $('panel').querySelector('[data-key], .block-style[open] summary')?.focus({ preventScroll: true });
      notice(fresh ? 'Block added' : 'Section duplicated');
    }
    function moveSection(n, pos) {
      const from = state.order.indexOf(n);
      if (fixed(n) || from < 0 || from === pos || pos < 0 || pos > lastMovable()) return;
      remember();
      state.order.splice(from, 1);
      state.order.splice(pos, 0, n);
      selectedSection = n;
      changed(true);
    }
    root.ondragstart = event => {
      dragging = event.target.closest('.block')?.dataset.section;
      if (dragging == null) return;
      event.dataTransfer.effectAllowed = 'move';
      event.dataTransfer.setData('text/plain', dragging);
    };
    root.ondragover = event => {
      const row = event.target.closest('.block');
      if (dragging == null || !row || fixed(+row.dataset.section)) return;
      event.preventDefault();
      const after = state.order.indexOf(+dragging) < state.order.indexOf(+row.dataset.section);
      row.dataset.drop = after ? 'after' : 'before';
    };
    root.ondragleave = event => event.target.closest('.block')?.removeAttribute('data-drop');
    root.ondragend = () => {
      dragging = null;
      root.querySelectorAll('[data-drop]').forEach(node => node.removeAttribute('data-drop'));
    };
    root.ondrop = event => {
      const row = event.target.closest('.block');
      if (dragging == null || !row) return;
      event.preventDefault();
      moveSection(+dragging, state.order.indexOf(+row.dataset.section));
      root.ondragend();
    };
    function checkFor(destination = reviewTarget, operation = reviewOperation) {
      return EmailChecks.inspect(pack, state, { destination, operation, output, message, design });
    }
    function checksPanel() {
      const links = kit || reviewOperation === 'images' ? [] : output.active.filter(f => f.type === 'link');
      return EmailChecksUI.picker(pack, reviewTarget, reviewOperation, output.images?.size) +
        (links.length ? '<hr><h2>Links</h2><p class="hint">Use http, https, mailto or tel. Leave provider-managed fields blank for automatic replacement.</p>' : '') +
        links.map(f => `<button class="jump-link" data-action="locate" data-value="${f.index}">${escape(sectionName(f.section))}${icon('arrow')}</button>` +
          fieldControl(f.index)).join('');
    }
    function reviewKitDestination() {
      reviewTarget = EmailChecks.accountTarget(state);
    }
    function review(destination, operation) {
      reviewTarget = destination;
      reviewOperation = operation || 'template';
      tab = 'checks';
      section = null;
      showEditor();
      panel();
      $('check-target').focus({ preventScroll: true });
    }
    function finding(action, item) {
      if (!item) return;
      const { field, palette, patch } = item;
      if (action === 'fix-color' || action === 'decorative') {
        remember();
        if (patch) state = EmailStyles.update(pack, state, item.section, patch);
        else state.values[field] = '';
        changed(true);
        const focus = $('checks-list').querySelector('[data-action="finding"]') || $('check-target');
        focus.focus({ preventScroll: true });
        notice(patch ? 'Contrast updated. Undo to restore.' : 'Decorative image. Undo to restore.');
        return;
      }
      const n = !kit && field != null && field !== 'brand' ? layout.fields[field]?.section : item.section;
      if (action === 'fix-accent') {
        selectField(null, 'brand', false);
        $('hex').focus();
      } else if (action === 'fix-palette') {
        paletteOpen = true;
        selectField(null, 'brand', false);
        const swatch = root.querySelector('[data-palette="' + palette + '"]');
        swatch?.click();
        root.querySelector('[data-palette-hex]')?.focus();
      } else if (patch) {
        styleSection = n;
        selectField(n, null, false);
        root.querySelector('[data-contrast="' + item.pair + '"]')?.focus();
      } else if (kit) {
        if (item.message != null && message !== item.message) {
          message = item.message;
          display();
          persist();
        }
        selectField(null, field, false);
      } else if (n >= 0 || field != null) {
        selectField(n >= 0 ? n : null, field, false);
        if (field == null) root.querySelector('.back-link')?.focus();
      }
      if (n >= 0) reveal(n);
    }
    function panel(reset = true) {
      if (!kit && section !== null && (!state.order.includes(section) || state.hidden.includes(section))) section = null;
      if (split() && tab === 'sections' && section === null) section = state.order.find(n => !state.hidden.includes(n));
      $('outline').hidden = !split();
      $('outline').innerHTML = split() ? outline() : '';
      const scroll = $('panel').scrollTop;
      $('tabs').innerHTML = [['design', 'Design'], ['sections', kit ? 'Messages' : split() ? 'Block' : 'Sections'], ['checks', 'Checks']]
        .map(([v, label]) => choice('tab', v, label, tab === v)).join('');
      $('panel').innerHTML = tab === 'design' ? designPanel() : tab === 'sections' ? sectionsPanel() : checksPanel();
      const palette = $('panel').querySelector('.design-palette');
      if (palette) {
        palette.ontoggle = () => { if (palette.isConnected) paletteOpen = palette.open; };
        EmailInspector.bindPalette($('panel'), (key, value) => {
          const next = EmailStyles.paint(pack, state, key, value);
          remember(!key || key === value ? '' : 'palette-' + key);
          state = next;
          changed(false, true);
        });
      }
      const details = $('panel').querySelector('.block-style');
      if (details) {
        details.ontoggle = () => {
          if (details.isConnected) styleSection = details.open ? section : null;
        };
        const context = contrastContext();
        EmailInspector.bind($('panel'), (key, value) => {
          styleSection = details.open ? section : null;
          const customized = changeStyle(key, value);
          Object.assign(context, contrastContext());
          return customized;
        }, context);
      }
      $('panel').scrollTop = reset ? 0 : scroll;
      if (tab === 'checks') checkStatus();
      highlight();
    }
    wide.onchange = () => panel(false);

    function highlight() {
      const selected = tab === 'sections' ? section : null;
      canvasActions();
      activeFrame.contentDocument?.querySelectorAll('[data-section]').forEach(node => {
        node.classList.toggle('selected', Number(node.dataset.section) === selected);
      });
    }

    // Keep block controls in the frame margin so they never cover editable
    // text, even when the preview is narrower than the selected section.
    function canvasActions() {
      const tools = $('canvas-actions');
      tools.hidden = kit || tab !== 'sections' || section == null || mode !== 'preview' ||
        previews.sampling || !state.order.includes(section) || state.hidden.includes(section);
      $('render-info').hidden = !tools.hidden;
      if (tools.hidden) return;
      const control = (name, symbol, title, disabled = false) =>
        `<button class="icon" data-canvas="${name}" title="${title}" aria-label="${title}" ${disabled ? 'disabled' : ''}>${icon(symbol)}</button>`;
      const repeat = section >= pack.sections.length || EmailCore.repeatable(pack, section);
      const footer = /^footer\b/i.test(layout.sections[section]);
      const html = `<span>${escape(sectionName(section))}</span>` +
        control('add', 'plus', footer ? 'Insert before footer' : 'Insert after selection', limit()) +
        (repeat ? control('duplicate', 'copy', 'Duplicate selection', limit()) : '') +
        control('move-up', 'up', 'Move selection up', fixed(section) || state.order[0] === section) +
        control('move-down', 'down', 'Move selection down', state.order.indexOf(section) >= lastMovable()) +
        (repeat ? control('save-block', 'folder', 'Save selection to library') : '');
      if (previousActions !== html) {
        tools.innerHTML = html;
        previousActions = html;
      }
    }

    function selectField(n, key, inline) {
      if (n == null && key == null) return;
      const inbox = kit ? key === 'brand' : n == null;
      tab = inbox ? 'design' : 'sections';
      section = n == null ? null : Number(n);
      if (!inline) showEditor();
      panel();
      const target = $('field-' + key);
      if (target) {
        if (!inline) target.focus({ preventScroll: true });
        target.closest('.field').classList.add('editing-field');
        target.scrollIntoView({ block: 'nearest' });
      }
      $('outline').querySelector('.selected')?.scrollIntoView({ block: 'nearest' });
    }
    function checkStatus() {
      report = checkFor();
      if ($('preset')) $('preset').value = String(EmailCore.presetIndex(pack, state));
      const label = !kit ? 'Download ZIP' : state.destination === 'cloudflare' ? 'Download Worker' : 'Download kit';
      $('zip').setAttribute('aria-label', label);
      $('zip').title = label;
      $('zip').querySelector('span').textContent = label;
      // Changing the review target must never disable an unrelated download.
      $('zip').disabled = kit ? EmailChecks.accountErrors(state).length > 0 :
        EmailCore.empty(pack, state) || (pack.otpSection != null && !EmailCore.validOTP(output));
      for (const button of $('source-actions').querySelectorAll('button')) button.disabled = $('zip').disabled;
      $('status').classList.toggle('warn', !!report.count);
      $('status').textContent = EmailChecksUI.summary(report);
      $('status').title = 'Smart Checks · ' + EmailChecks.destinations(pack)[reviewTarget];
      if ($('checks-list')) EmailChecksUI.paint($('checks-list'), report, pack, state, sectionName);
    }
    function scrollFrame() {
      if (current !== generation) return;
      EmailInline.close();
      const doc = activeFrame.contentDocument;
      const block = doc?.querySelector('[data-section="' + selectedSection + '"]');
      selectedSection = null;
      if (block) {
        activeFrame.contentWindow.scrollTo(0, block.offsetTop);
      } else activeFrame.contentWindow?.scrollTo(0, pendingScroll);
      if (!doc) return;
      highlight();
      design = EmailDesignContrast.inspect(doc, pack, state);
      checkStatus();
      if (previews.sampling || mode !== 'preview') return;
      EmailInline.bind(doc, {
        root,
        select: selectField,
        eligible: key => !kit && EmailFormat.eligible(layout, key),
        marks: key => state.marks?.[key] || [],
        value: key => valueOf(layout, state, key),
        format(key, marks) {
          if (kit || !EmailFormat.eligible(layout, key)) return;
          remember();
          state = EmailFormat.set(state, key, marks);
          persist();
          display(false, true);
        },
        edit(key, value) {
          if (kit || !['copy', 'button'].includes(layout.fields[key]?.type)) return;
          remember(key);
          setText(key, value);
          const input = $('field-' + key);
          if (input) input.value = value;
          persist();
          display(false, true);
        },
        end() { lastInput = ''; },
      });
    }
    activeFrame.onload = scrollFrame;

    function display(debounce = false, keepFrame = false) {
      output = kit ? AccountKit.render(state.messages[message], state, pack) : EmailCore.render(layout, state);
      const viewing = mode === 'preview';
      const sample = viewing ? previews.sample(state) : state;
      const shown = sample === state ? output : kit ? AccountKit.render(sample.messages[message], sample, pack)
        : EmailCore.render(layout, sample);
      $('stage').classList.toggle('source', !viewing);
      if (blank) $('canvas-start').hidden = !viewing || !EmailCore.empty(pack, state) || limit();
      $('devices').hidden = !viewing;
      $('source-actions').hidden = viewing;
      $('code').hidden = viewing;
      $('mail-title').textContent = shown.subject || 'Add subject';
      $('mail-preview').textContent = shown.preheader || 'Add preview text';
      previews.update(shown, sample.brand, viewing);
      $('stage').classList.toggle('phone', width === 'mobile' && viewing);
      $('render-info').textContent = (new Blob([output.html]).size / 1000).toFixed(1) + ' kB HTML · ' +
        (viewing && previews.sampling ? previews.caption : kit ? state.messages[message].name : viewing ? 'Select text to format' : 'Source');
      checkStatus();
      clearTimeout(frameTimer);
      if (keepFrame) return;
      canvasActions();
      if (!viewing) {
        EmailInline.close();
        $('code').textContent = output[mode];
        return;
      }
      frameTimer = setTimeout(() => {
        if (!activeFrame.isConnected) return;
        pendingScroll = activeFrame.contentWindow?.scrollY || 0;
        const html = kit ? AccountKit.render(sample.messages[message], sample, marked).html : EmailCore.render(marked, sample, true).html;
        activeFrame.srcdoc = preview(html, pack, state.uploads, previews.options);
      }, debounce ? 130 : 0);
    }
    function changed(rebuild = false, debounce = false) {
      if (rebuild) updateLayout();
      if (mode !== 'preview') design = [];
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
        const f = layout.fields[key];
        if (f.type === 'image') {
          delete state.uploads[key];
          value = value.trim() || f.raw;
        }
        if (f.type === 'link') value = value.trim();
        setText(key, value);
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
    function onImport(next, saved) {
      if (current === generation) resume(next, saved);
    }
    function library(mode) {
      EmailLibrary.open({
        mode, pack, project: EmailDelivery.project(pack, state, message), onImport,
        onBrand(next) {
          remember();
          profile = next;
          state.brand = next.brand;
          state.accent = next.accent;
          changed(true);
        },
      });
    }
    // Contact details are inserted into explicitly selected fields only.
    // Never auto-fill a private action or unsubscribe URL.
    function profileOptions(index, f) {
      if (!profile || state.brand !== profile.brand || !['copy', 'link'].includes(f.type)) return '';
      const { link, fallback } = EmailCore.actionFields(pack);
      if (index === link || index === fallback || /unsubscribe/i.test(f.raw) ||
          (f.type === 'link' && /unsubscribe/i.test(layout.fields[index + 1]?.raw))) return '';
      const entries = [['website', 'Website'], ['email', 'Email'], ['address', 'Address']];
      const buttons = entries.filter(([k]) => profile[k] && (f.type !== 'link' || k !== 'address'))
        .map(([k, label]) => `<button data-action="insert" data-index="${index}" data-value="${k}">${label}</button>`);
      return buttons.length ? `<div class="profile-insert">Use ${buttons.join('')}</div>` : '';
    }
    function delivery() {
      EmailSend.open({
        pack, project: EmailDelivery.project(pack, state, message), subject: output.subject, imageCount: output.images?.size,
        checkFor, review,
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
        onImport,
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
      notice(checkFor(kit ? EmailChecks.accountTarget(state) : 'source', 'template').count ? 'Draft ZIP ready. See Checks before sending.' : 'Your ZIP is ready.');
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
      if (target.id === 'check-target') review(value);
      else if (target.id === 'check-operation') {
        reviewOperation = value;
        panel(false);
        $('check-operation').focus({ preventScroll: true });
      } else if (target.dataset.upload) upload(target);
      else if (target.id === 'preset') {
        if (EmailCore.presetIndex(pack, state) === -1 &&
            !confirm('Replace your custom text for this preset? Your brand, links and layout will stay the same.')) {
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
        remember(); state[target.id] = value;
        if (target.id === 'destination') reviewKitDestination();
        changed(true);
      } else if (target.id === 'hex') swatches();
      else if (!kit && layout.fields[target.dataset.key]?.type === 'image') {
        const original = layout.fields[target.dataset.key].raw;
        const thumb = target.closest('.asset').querySelector('img');
        if (!thumb) return;
        if (validURL(value, true)) thumb.src = value;
        else thumb.src = 'data:image/' + (original.endsWith('.png') ? 'png' : 'jpeg') + ';base64,' + EmailCore.asset(pack, original);
      }
    };

    root.onclick = event => {
      const b = event.target.closest('[data-action],[data-canvas]');
      if (!b) return;
      const { action = b.dataset.canvas, value } = b.dataset;
      const n = Number(b.closest('[data-section]')?.dataset.section);
      if (action === 'projects' || action === 'brands') library(action);
      if (action === 'inbox') selectField(null, value, false);
      if (action === 'links' && !kit) EmailLinks.open({
        pack, state, profile,
        onApply(next, count) {
          if (current !== generation) return;
          remember();
          state = next;
          changed(true);
          notice(count + (count === 1 ? ' link updated.' : ' links updated.') + ' Undo to restore.');
        },
        onLocate(field) {
          if (current !== generation) return;
          const n = layout.fields[field].section;
          selectField(n, field, false);
          reveal(n);
        },
      });
      if (['finding', 'fix-color', 'decorative', 'fix-palette', 'fix-accent'].includes(action)) {
        finding(action, report.items[Number(value)]);
      }
      if (action === 'size-section') finding(action, { section: Number(value) });
      if (action === 'locate') {
        const n = layout.fields[value].section;
        selectField(n, value, false);
        reveal(n);
      }
      if (action === 'insert') {
        const index = b.dataset.index;
        const input = $('field-' + index);
        input.value = (value === 'email' && layout.fields[index].type === 'link' ? 'mailto:' : '') + profile[value];
        lastInput = '';
        textChange(input);
        input.focus();
      }
      if (action === 'add' || action === 'choose') chooseBlock();
      if (action === 'save-block') EmailBlocks.save(pack, state, section);
      if (action === 'duplicate') addSection(EmailCore.duplicate(pack, state, section), false);
      if (action === 'remove') {
        const next = EmailCore.removeCopy(pack, state, section);
        remember();
        state = next;
        section = null;
        if (split()) tab = 'design';
        changed(true);
        notice('Block removed. Undo to bring it back.');
      }
      if (action === 'move-up' || action === 'move-down') {
        moveSection(section, state.order.indexOf(section) + (action === 'move-up' ? -1 : 1));
        const key = b.dataset.canvas ? 'canvas' : 'action';
        root.querySelector('[data-' + key + '="' + action + '"]')?.focus({ preventScroll: true });
      }
      if (action === 'delivery') delivery();
      if (action === 'zip') zip();
      if (action === 'copy') copy();
      if (action === 'single') download((kit ? output.key : filename(id)) + '.' + (mode === 'text' ? 'txt' : mode), output[mode]);
      if (action === 'jump') {
        const on = $('editor').classList.toggle('show-preview');
        b.innerHTML = on ? icon('back') + ' Edit email' : 'Preview email ' + icon('arrow');
      }
      if (['tab', 'next', 'checks', 'list', 'section'].includes(action)) {
        const previous = section;
        section = action === 'section' ? n : null;
        tab = action === 'checks' ? 'checks' : action === 'tab' ? value : 'sections';
        if (action === 'list' && split()) tab = 'design';
        showEditor();
        panel();
        if (action === 'list' && split()) {
          $('outline').querySelector('[data-section="' + previous + '"] [data-action="section"]')?.focus();
        }
        if (section !== null) reveal(section);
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
        if (action === 'toggle') {
          remember();
          if (state.hidden.includes(n)) state.hidden.splice(state.hidden.indexOf(n), 1);
          else state.hidden.push(n);
          selectedSection = n;
          changed(true);
        } else {
          moveSection(n, state.order.indexOf(n) + (action === 'up' ? -1 : 1));
        }
        root.querySelector('[data-section="' + n + '"] [data-action="' + action + '"]')?.focus({ preventScroll: true });
      }
      if (action === 'reset' && confirm('Restore the original design and content?')) {
        remember(); state = fresh(); section = null; message = 0;
        if (kit) reviewKitDestination();
        changed(true);
      }
      if (action === 'undo' || action === 'redo') {
        const [from, to] = action === 'undo' ? [undo, redo] : [redo, undo];
        if (from.length) {
          to.push(state);
          const before = state.destination;
          state = from.pop();
          if (kit && before !== state.destination) reviewKitDestination();
          lastInput = '';
          changed(true);
          historyButtons();
        }
      }
    };
    function reveal(n) {
      if (mode !== 'preview') {
        selectedSection = n;
        $('formats').querySelector('[data-value="preview"]').click();
        return;
      }
      const el = activeFrame.contentDocument?.querySelector('[data-section="' + n + '"]');
      if (el) activeFrame.contentWindow.scrollTo(0, el.offsetTop);
      else selectedSection = n;
    }

    display();
    panel();
    persist();
  }

  function resume(pack, saved, row) {
    const id = pack.id ?? 'account';
    EmailRecovery.start(id, row);
    sessions.set(id, saved);
    const hash = id === 'account' ? '#workbench' : '#edit/' + id;
    if (location.hash === hash) return open(pack, id === 'account');
    location.hash = hash;
  }

  function startBlank() {
    const pack = EmailPacks.blank;
    return resume(pack, { state: EmailCore.draft(pack), message: 0 });
  }

  function close() {
    ++generation;
    EmailInline.close();
    EmailRecovery.flush();
    wide.onchange = null;
    root.replaceChildren();
    root.onclick = root.oninput = root.onchange = null;
    root.ondragstart = root.ondragover = root.ondragleave = root.ondrop = root.ondragend = null;
  }
  globalThis.EmailWorkbench = { open, close, resume, startBlank, forget: id => sessions.delete(id) };
})();
