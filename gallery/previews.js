// Per-editor viewing preferences. They never enter drafts or provider payloads.
(() => {
  'use strict';
  function mount(root, refresh) {
    const { icon } = EmailUI;
    const devices = root.querySelector('#devices');
    const header = root.querySelector('.mail-top');
    const options = { imagesOff: false, systemFonts: false, inbox: false };
    const sampleBrand = 'Cedar Grove Community Arts & Education Foundation';
    let example = '';
    const tools = document.createElement('div');
    tools.id = 'preview-tools';
    devices.after(tools);
    tools.innerHTML = `
      <button id="preview-options" type="button" aria-label="Preview options" title="Preview options"
        aria-controls="preview-settings" aria-expanded="false">
        ${icon('eye')}<span>View</span>${icon('down')}
      </button>
      <div id="preview-settings" role="group" aria-labelledby="preview-heading" hidden>
        <div class="preview-caption">
          <strong id="preview-heading">Preview options</strong>
          <button type="button" id="preview-reset">Reset</button>
        </div>
        <label><input type="checkbox" name="imagesOff">
          <span>Images off<small>Show alt text and hide backgrounds.</small></span></label>
        <label><input type="checkbox" name="systemFonts">
          <span>System fonts<small>Check wrapping in the device font.</small></span></label>
        <label><input type="checkbox" name="inbox">
          <span>Inbox sample<small>Use your brand as the sender name.</small></span></label>
        <div class="brand-preview">
          <strong id="preview-brand-label">Brand name</strong>
          <div class="segments" role="group" aria-labelledby="preview-brand-label">
            <button type="button" data-sample="">Draft</button>
            <button type="button" data-sample="long">Long</button>
            <button type="button" data-sample="missing">Missing</button>
          </div>
        </div>
        <p>Simulation only. Exports stay unchanged.</p>
      </div>`;
    tools.prepend(devices);
    header.insertAdjacentHTML('afterbegin', `
      <span class="sample-avatar" aria-hidden="true"></span>
      <button type="button" id="sample-sender" data-action="inbox" data-value="brand" title="Edit brand name"></button>
      <span class="sample-caption">Inbox sample</span>`);

    const trigger = tools.querySelector('#preview-options');
    const menu = tools.querySelector('#preview-settings');
    const reset = tools.querySelector('#preview-reset');
    const inputs = [...menu.querySelectorAll('input')];
    const samples = [...menu.querySelectorAll('[data-sample]')];
    const sender = header.querySelector('#sample-sender');
    function show(open) {
      trigger.setAttribute('aria-expanded', open);
      menu.hidden = !open;
      if (open) {
        const rect = trigger.getBoundingClientRect();
        menu.style.setProperty('--top', Math.round(rect.bottom + 7) + 'px');
        menu.style.setProperty('--right', Math.round(innerWidth - rect.right) + 'px');
        trigger.focus({ preventScroll: true });
        menu.scrollTop = 0;
      }
    }
    trigger.onclick = () => show(menu.hidden);
    devices.addEventListener('click', () => show(false));
    tools.addEventListener('keydown', event => {
      if (event.key === 'Escape' && !menu.hidden) {
        event.preventDefault();
        show(false);
        trigger.focus();
      }
    });
    tools.addEventListener('focusout', () => {
      requestAnimationFrame(() => { if (!tools.contains(document.activeElement)) show(false); });
    });

    function selected() {
      const active = inputs.filter(input => input.checked).map(input => input.labels[0].querySelector('span').firstChild.data);
      for (const button of samples) button.setAttribute('aria-pressed', button.dataset.sample === example);
      if (example) active.push(example === 'long' ? 'Long brand' : 'Missing brand');
      const label = ['Preview options', ...active].join(' · ');
      trigger.title = label;
      trigger.setAttribute('aria-description', label);
      trigger.classList.toggle('active', !!active.length);
      reset.disabled = !active.length;
    }
    for (const button of samples) button.onclick = () => {
      example = button.dataset.sample;
      selected();
      refresh();
    };
    menu.onchange = event => {
      const input = event.target;
      options[input.name] = input.checked;
      selected();
      refresh();
    };
    reset.onclick = () => {
      example = '';
      for (const input of inputs) options[input.name] = input.checked = false;
      inputs[0].focus();
      selected();
      refresh();
    };
    selected();

    function update(output, brand, viewing) {
      tools.hidden = !viewing;
      if (!viewing) show(false);
      header.classList.toggle('inbox-sample', options.inbox);
      const readOnly = viewing && !!example;
      header.classList.toggle('brand-sample', readOnly);
      for (const button of header.querySelectorAll('button')) button.disabled = readOnly;
      const name = brand.trim() || 'No sender name';
      sender.textContent = name;
      sender.title = readOnly ? name : 'Edit brand name';
      header.querySelector('.sample-avatar').textContent = brand.trim() ? [...name][0].toUpperCase() : '?';
      header.querySelector('#mail-title').title = readOnly ? output.subject : 'Edit subject';
      header.querySelector('#mail-preview').title = readOnly ? output.preheader : 'Edit preview text';
    }
    function sample(state) {
      return example ? { ...state, brand: example === 'long' ? sampleBrand : '' } : state;
    }
    return {
      options, update, sample,
      get sampling() { return !!example; },
      get caption() { return example === 'long' ? 'Long brand · Read only' : example ? 'Missing brand · Read only' : ''; },
    };
  }

  globalThis.EmailPreviews = { mount };
})();
