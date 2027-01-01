// Only known solid text/background pairs in the shared block markup.
// Querying the inspector and opening existing drafts must never change colors.
(() => {
  'use strict';
  const rgb = hex => hex.slice(1).match(/../g).map(pair => parseInt(pair, 16));

  // WCAG relative luminance in linear sRGB. Compare before formatting ratios.
  function luminance(hex) {
    const [r, g, b] = rgb(hex).map(byte => byte / 255)
      .map(c => c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  }
  function ratio(a, b) {
    const x = luminance(a), y = luminance(b);
    return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
  }

  // Try both shading and tinting. Stop at the first passing 8-bit mix in
  // each direction, choosing the one with the smaller change to the RGB.
  function adjust(color, background, min) {
    const from = rgb(color);
    let best, distance = Infinity;
    for (const endpoint of [0, 255]) {
      const mix = amount => '#' + from.map(byte =>
        Math.round(byte + (endpoint - byte) * amount / 255).toString(16).padStart(2, '0')).join('');
      let low = 0, high = 255;
      if (ratio(mix(high), background) < min) continue;
      while (high - low > 1) {
        const mid = Math.floor((high + low) / 2);
        if (ratio(mix(mid), background) >= min) high = mid;
        else low = mid;
      }
      const next = mix(high);
      const delta = rgb(next).reduce((sum, byte, i) => sum + (byte - from[i]) ** 2, 0);
      if (delta < distance) { best = next; distance = delta; }
    }
    return best;
  }

  function pairs(type, overrides, state, pack) {
    const style = EmailStyles.effective(type, overrides, state.accent);
    if (!style.background || type === 'divider') return [];
    const modes = [style.left, style.right];
    if (type === 'columns' && modes.every(mode => mode === 'image')) return [];
    const hasButton = type === 'button' || type === 'hero';
    const results = [];
    function check(label, key, size, bold) {
      const button = hasButton && key === 'accent';
      const background = button ? style.accent : style.background;
      // An inherited, unchanged brand accent still uses the original
      // template's foreground. An explicit override invokes automatic ink.
      const color = button ? (overrides?.accent || state.accent !== pack.accent
        ? EmailCore.ink(background) : pack.foreground) : style[key];
      const value = ratio(color, background);
      const min = size >= (bold ? 19 : 24) ? 3 : 4.5;
      const patch = value >= min ? {} : { [key]: button ? background : adjust(color, background, min) };
      results.push({ label, ratio: value, min, patch });
    }
    if (style.headingSize) check('Heading', 'headingColor', style.headingSize, true);
    if (style.color) check(type === 'quote' ? 'Quote' : 'Text', 'color', style.size, false);
    if (type === 'quote') check('Attribution', 'headingColor', 16, true);
    if (hasButton) check('Button text', 'accent', type === 'hero' ? 16 : style.size, true);
    else if (style.accent && (type !== 'columns' || modes.some(mode => mode === 'text' || mode === 'story'))) {
      check('Link', 'accent', style.size, true);
    }
    return results;
  }
  function defaults(type, state, pack) {
    return Object.assign({}, ...pairs(type, undefined, state, pack).map(pair => pair.patch));
  }

  globalThis.EmailContrast = { ratio, pairs, defaults };
})();
