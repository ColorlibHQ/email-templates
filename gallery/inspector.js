// The editor owns block state and history. Only validated style values are sent
// back to it. Its regular field controls stay outside the Style disclosure.
(() => {
  'use strict';
  const { escape } = EmailCore;
  const { icon } = EmailUI;
  const fonts = { sans: 'Sans serif', serif: 'Serif', verdana: 'Verdana', mono: 'Monospace' };
  const components = { story: 'Image, text & link', text: 'Text & link', image: 'Image only', copy: 'Text only' };
  const ratios = [40, 50, 60];
  const alignments = ['left', 'center', 'right'];

  function dropdown(key, title, choices, current) {
    const options = Object.entries(choices).map(([v, label]) =>
      `<option value="${v}" ${v === current ? 'selected' : ''}>${escape(label)}</option>`).join('');
    return `<label class="style-field style-full">${title}<select data-style="${key}">${options}</select></label>`;
  }

  function choices(key, title, values, current) {
    const buttons = values.map(value => {
      const ratio = key === 'ratio';
      const text = ratio ? value + ' / ' + (100 - value) : value[0].toUpperCase() + value.slice(1);
      const name = ratio ? `aria-label="${value}% left, ${100 - value}% right"` : '';
      return `<button type="button" data-style="${key}" value="${value}" ${name} aria-pressed="${value === current}">
        ${ratio ? '<span aria-hidden="true" class="column-diagram"></span>' : ''}${text}</button>`;
    });
    return `<div class="style-field style-full">${title}
      <div class="segments" role="group" aria-label="${title}">${buttons.join('')}</div></div>`;
  }

  function number(key, title, value) {
    const [min, max] = EmailStyles.rules[key];
    const decimal = key === 'lineHeight';
    const range = min + '–' + max + (decimal ? ' in steps of 0.1' : ' px');
    return `<label class="style-field">${title}
      <span class="style-value"><input type="number" data-style="${key}" required title="${range}"
        min="${min}" max="${max}" step="${decimal ? 0.1 : 1}" inputmode="${decimal ? 'decimal' : 'numeric'}"
        value="${escape(String(value))}" aria-label="${title}${decimal ? '' : ' in pixels'}">
        ${decimal ? '' : '<small aria-hidden="true">px</small>'}</span>
      <small class="style-error">${range}</small></label>`;
  }

  function color(key, title, value) {
    const hex = escape(value);
    return `<div class="style-field">${title}
      <div class="style-value">
        <input type="color" ${key ? 'data-style="' + key + '"' : 'data-palette-color'} aria-label="${title}" value="${hex}">
        <input type="text" ${key ? 'data-hex="' + key + '"' : 'data-palette-hex'} aria-label="${title} hex" value="${hex}" spellcheck="false"
          required maxlength="7" pattern="#?[a-fA-F0-9]{6}" autocomplete="off">
      </div>
      <small class="style-error">Use #RRGGBB</small></div>`;
  }

  function bindColor(control, change) {
    const hex = control.nextElementSibling;
    control.oninput = () => {
      hex.value = control.value;
      change(control.value);
    };
    hex.oninput = () => {
      if (!hex.validity.valid) return;
      control.value = '#' + hex.value.replace('#', '');
      change(control.value);
    };
    hex.onblur = () => { hex.value = control.value; };
  }

  function columns(style, controls) {
    return `<div class="column-config">
        <div class="column-head">
          ${number('gap', 'Gap', style.gap)}
          <button type="button" data-style="swap"><span aria-hidden="true">⇄</span> Swap sides</button>
        </div>
        ${choices('ratio', 'Column widths', ratios, style.ratio)}
        ${dropdown('left', 'Left', components, style.left)}
        ${dropdown('right', 'Right', components, style.right)}
      </div>
      <fieldset class="column-content"><legend>Left column</legend>${controls.slice(0, 6).join('')}</fieldset>
      <fieldset class="column-content"><legend>Right column</legend>${controls.slice(6).join('')}</fieldset>`;
  }

  function contrastPairs(context) {
    if (!context) return [];
    const { type, overrides, state, pack } = context;
    return EmailContrast.pairs(type, overrides, state, pack);
  }

  function contrastRows(pairs) {
    const rows = pairs.map(({ label, ratio, min, patch }) => {
      // Never round a failing value up to the displayed minimum.
      const score = (Math.floor(ratio * 100) / 100).toFixed(2);
      let action = `<span class="contrast-pass">${icon('check')}<span class="sr">Pass</span></span>`;
      if (ratio < min) {
        const color = label === 'Button text' ? EmailCore.ink(patch.accent) : Object.values(patch)[0];
        const title = 'Fix ' + label.toLowerCase() + ' contrast with ' + color.toUpperCase();
        action = `<button type="button" data-fix-contrast="${label}" title="${title}" aria-label="${title}">
          <span style="background:${color}"></span>Fix</button>`;
      }
      return `<div data-contrast="${label}" tabindex="-1" class="${ratio < min ? 'contrast-low' : ''}">
        <span>${label}</span><span>${score}:1 / ${min}:1</span>${action}</div>`;
    });
    return `<div class="contrast-head"><strong>Contrast</strong><span>Ratio / AA min.</span></div>${rows.join('')}`;
  }

  function panel(type, style, controls, customized, expanded, context) {
    const has = key => Object.hasOwn(style, key);
    const pairs = contrastPairs(context);
    const colors = {
      background: 'Background', color: type === 'divider' ? 'Line color' : 'Text color',
      headingColor: type === 'quote' ? 'Attribution' : 'Heading color',
      accent: ['button', 'hero'].includes(type) ? 'Button color' : 'Link color',
    };
    const sizes = {
      size: 'Text size', headingSize: 'Heading size', lineHeight: 'Line height',
      radius: 'Corner radius', thickness: 'Line thickness', height: 'Height',
    };
    function fields(labels, render) {
      return Object.keys(labels).filter(has).map(key => render(key, labels[key], style[key])).join('');
    }
    return `<details class="block-style" ${expanded ? 'open' : ''}>
        <summary>${icon('edit')} Style <small ${customized ? '' : 'hidden'}>Customized</small>${icon('down')}</summary>
        <div class="style-grid">
          ${fields(colors, color)}
          ${pairs.length ? `<div class="block-contrast style-full" role="group" aria-label="Text contrast" aria-live="polite">
            ${contrastRows(pairs)}</div>` : ''}
          ${has('align') ? choices('align', 'Alignment', alignments, style.align) : ''}
          ${has('font') ? dropdown('font', 'Font', fonts, style.font) : ''}
          ${fields(sizes, number)}
          ${['top', 'bottom', 'inset'].some(has) ? `<div class="style-padding style-full" role="group" aria-label="Padding">
            <div>Padding</div>${fields({ top: 'Top', bottom: 'Bottom', inset: 'Sides' }, number)}</div>` : ''}
          <button type="button" class="style-full" data-style="reset">${icon('reset')} Reset style</button>
        </div>
      </details>
      ${type === 'columns' ? columns(style, controls) : controls.join('')}`;
  }

  function bind(root, change, context) {
    const details = root.querySelector('.block-style');
    if (!details) return;
    const contrast = details.querySelector('.block-contrast');
    if (contrast) contrast.onclick = event => {
      const button = event.target.closest('[data-fix-contrast]');
      if (!button) return;
      const label = button.dataset.fixContrast;
      const pair = contrastPairs(context).find(p => p.label === label);
      if (pair && pair.ratio < pair.min) {
        change('contrast', pair.patch);
        root.querySelector('[data-contrast="' + label + '"]')?.focus({ preventScroll: true });
      }
    };
    function apply(key, value) {
      const customized = change(key, value);
      if (details.isConnected) {
        details.querySelector('summary small').hidden = customized === false;
        if (contrast && ['background', 'color', 'headingColor', 'accent', 'size', 'headingSize'].includes(key)) {
          contrast.innerHTML = contrastRows(contrastPairs(context));
        }
      } else root.querySelector('[data-style="' + key + '"]')?.focus({ preventScroll: true });
    }
    for (const control of root.querySelectorAll('[data-style]')) {
      const key = control.dataset.style;
      if (control.tagName === 'BUTTON') {
        control.onclick = () => {
          if (key === 'swap' || key === 'reset') return apply(key);
          const value = key === 'ratio' ? Number(control.value) : control.value;
          if (!(key === 'ratio' ? ratios : alignments).includes(value)) return;
          if (control.getAttribute('aria-pressed') === 'true') return;
          for (const button of control.parentNode.children) button.setAttribute('aria-pressed', button === control);
          apply(key, value);
        };
      } else if (control.tagName === 'SELECT') {
        control.onchange = () => {
          if (Object.hasOwn(key === 'font' ? fonts : components, control.value)) apply(key, control.value);
        };
      } else if (control.type === 'color') {
        bindColor(control, value => apply(key, value));
      } else if (control.type === 'number') {
        let last = control.value;
        control.oninput = () => {
          if (!control.validity.valid) return;
          last = control.value;
          apply(key, control.valueAsNumber);
        };
        control.onblur = () => { control.value = last; };
      }
    }
  }

  function palette(colors, overrides, expanded) {
    if (!colors?.length) return '';
    const buttons = colors.map(original => {
      const current = overrides?.[original] ?? original;
      return `<button type="button" data-palette="${escape(original)}" data-palette-value="${escape(current)}">
        ${icon('check')}</button>`;
    });
    return `<details class="design-palette" ${expanded ? 'open' : ''}>
      <summary>${icon('edit')} Design colors <small></small>${icon('down')}</summary>
      <p class="hint">Change matching colors across the original design. Added blocks have their own styles.</p>
      <div class="palette-swatches" role="group" aria-label="Choose a design color">${buttons.join('')}</div>
      <div class="palette-pair">
        <div class="style-field">Original
          <div class="palette-original"><span></span><output></output></div>
        </div>
        ${color(null, 'New color', colors[0])}
        <button type="button" data-palette-reset>${icon('reset')} Reset color</button>
        <button type="button" data-palette-reset-all>Reset all</button>
      </div>
    </details>`;
  }

  function bindPalette(root, change) {
    const details = root.querySelector('.design-palette');
    if (!details) return;
    const buttons = [...details.querySelectorAll('[data-palette]')];
    const picker = details.querySelector('[data-palette-color]');
    const reset = details.querySelector('[data-palette-reset]');
    const all = details.querySelector('[data-palette-reset-all]');
    let active;
    function update() {
      let edited = 0;
      for (const button of buttons) {
        const { palette: original, paletteValue: value } = button.dataset;
        const custom = original !== value;
        if (custom) edited++;
        const name = custom ? 'Change ' + original + ' (now ' + value + ')' : 'Change ' + original;
        button.setAttribute('aria-label', name);
        button.title = name;
        button.setAttribute('aria-pressed', button === active);
        button.classList.toggle('modified', custom);
        button.style.backgroundColor = value;
        button.style.color = EmailCore.ink(value);
      }
      details.querySelector('summary small').textContent = edited ? edited + ' edited' : buttons.length;
      reset.disabled = active.dataset.palette === active.dataset.paletteValue;
      all.disabled = edited === 0;
    }
    function select(button) {
      active = button;
      details.querySelector('.palette-original span').style.backgroundColor = button.dataset.palette;
      details.querySelector('.palette-original output').value = button.dataset.palette;
      picker.value = picker.nextElementSibling.value = button.dataset.paletteValue;
      update();
    }
    for (const button of buttons) button.onclick = () => select(button);
    bindColor(picker, value => {
      if (value === active.dataset.paletteValue) return;
      active.dataset.paletteValue = value;
      update();
      change(active.dataset.palette, value);
    });
    reset.onclick = () => {
      active.dataset.paletteValue = active.dataset.palette;
      select(active);
      active.focus();
      change(active.dataset.palette, active.dataset.palette);
    };
    all.onclick = () => {
      for (const button of buttons) button.dataset.paletteValue = button.dataset.palette;
      select(active);
      active.focus();
      change(null, null);
    };
    select(buttons[0]);
  }

  globalThis.EmailInspector = { panel, bind, palette, bindPalette };
})();
