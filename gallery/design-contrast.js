// Inspect the rendered email because MJML applies typography and backgrounds
// to different nested elements. Only the editor preview has field markers.
(() => {
  'use strict';
  function solid(value) {
    const rgb = /^rgb\((\d+),\s*(\d+),\s*(\d+)\)$/.exec(value);
    return rgb ? '#' + rgb.slice(1).map(n => Number(n).toString(16).padStart(2, '0')).join('') : null;
  }

  function inspect(doc, pack, state) {
    const view = doc?.defaultView;
    if (!view || !pack?.sections || pack.id === 'account') return [];
    const surfaces = new Map(), seen = new Set(), findings = [];
    const layout = EmailCore.expand(pack, state);
    // When two colors collapse onto the same value, point to the changed
    // swatch first so its author can undo the edit that removed contrast.
    const swatches = new Map();
    for (const key of EmailStyles.palette(pack)) {
      if (!state.palette?.[key]) swatches.set(key.toLowerCase(), key);
    }
    for (const [key, color] of Object.entries(state.palette || {})) swatches.set(color.toLowerCase(), key);

    // An opaque inner panel can cover a photo. Opacity or a filter on the
    // whole group, however, changes both the panel and the text it contains.
    function surface(node) {
      if (!node) return { background: null };
      if (surfaces.has(node)) return surfaces.get(node);
      const parent = surface(node.parentElement);
      const style = view.getComputedStyle(node);
      const hidden = parent.hidden || style.display === 'none' || style.opacity === '0';
      const blended = parent.blended || style.opacity !== '1' || style.filter !== 'none' || style.mixBlendMode !== 'normal';
      let background = null;
      if (!blended && style.backgroundImage === 'none') {
        background = style.backgroundColor === 'rgba(0, 0, 0, 0)' ? parent.background : solid(style.backgroundColor);
      }
      const result = { background, hidden, blended };
      surfaces.set(node, result);
      return result;
    }

    for (const node of doc.querySelectorAll('[data-inline][data-field]')) {
      const field = Number(node.dataset.field);
      const section = Number(node.closest('[data-section]')?.dataset.section);
      const prop = layout.fields[field];
      if (prop?.section !== section || !node.textContent.trim() || state.hidden.includes(section) ||
          EmailCore.portable(EmailStyles.source(pack, state, section))) continue;
      // Start at the authored parent. The wrapper's own background is the
      // editor's transient hover/focus highlight and never reaches an inbox.
      const { background, hidden } = surface(node.parentElement);
      const style = view.getComputedStyle(node);
      const size = parseFloat(style.fontSize);
      if (hidden || style.visibility !== 'visible' || !size || !node.getClientRects().length) continue;
      const color = solid(style.color);
      // Large text is 18 pt regular or 14 pt bold. CSS reports pixels.
      const large = size >= (Number(style.fontWeight) >= 700 ? 14 : 18) * 96 / 72;
      const min = large ? 3 : 4.5;
      const ratio = color && background ? EmailContrast.ratio(color, background) : null;
      if (ratio !== null && ratio >= min) continue;
      const key = ratio === null ? section : [section, color, background, min].join('/');
      if (seen.has(key)) continue;
      seen.add(key);
      const button = prop.type === 'button';
      const label = button ? 'Button text' : node.closest('a') ? 'Link' : node.closest('h1,h2,h3,h4,h5,h6') ? 'Heading' : 'Text';
      const issue = { section, field, label, ratio, min, color, background };
      // Brand buttons often share their ink color with an unrelated swatch.
      if (ratio !== null && (button ? background : color) === state.accent.toLowerCase()) {
        issue.accent = true;
      } else if (ratio !== null) {
        const palette = swatches.get(color) || swatches.get(background);
        if (palette) issue.palette = palette;
      }
      findings.push(issue);
    }
    return findings;
  }

  globalThis.EmailDesignContrast = { inspect };
})();
