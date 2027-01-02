(() => {
  'use strict';
  const { escape } = EmailCore;
  const { icon } = EmailUI;
  const titles = {
    block: 'Fix before export', contrast: 'Contrast', edit: 'Edit in Workbench',
    review: 'Review manually', supply: 'Supply at send time', handled: 'Handled by destination',
  };

  function picker(pack, target, operation, images) {
    const all = EmailChecks.destinations(pack);
    const available = !EmailDelivery.transactional(pack.id ?? 'account') && ['plunk', 'listmonk'].includes(target);
    const uploads = ['plunk', 'listmonk', 'mautic'].includes(target) && (images || operation === 'images');
    return `<h2>Smart Checks</h2>
      ${pack.id ? `<button id="manage-links" data-action="links">${icon('link')} Manage links</button>` : ''}
      <label class="field">Check for
        <select id="check-target">${Object.entries(all).map(([v, title]) =>
          '<option value="' + v + '"' + (v === target ? ' selected' : '') + '>' + title + '</option>').join('')}</select>
      </label>
      ${available || uploads ? `<label class="field">Export type<select id="check-operation">
        <option value="template">Template</option>
        ${available ? `<option value="campaign" ${operation === 'campaign' ? 'selected' : ''}>Campaign draft</option>` : ''}
        ${uploads ? `<option value="images" ${operation === 'images' ? 'selected' : ''}>Images only</option>` : ''}
      </select></label>` : ''}
      <div id="checks-list"></div>`;
  }

  function row(item, index, sectionName) {
    const { section, field, title, detail, palette, decorative, patch } = item;
    const where = section >= 0 ? sectionName(section) : '';
    const jump = field != null || section >= 0;
    const body = `${where ? '<small>' + escape(where) + '</small>' : ''}
      <strong>${escape(title)}</strong>${detail ? '<span>' + escape(detail) + '</span>' : ''}`;
    const action = (code, name) => `<button data-action="${code}" data-value="${index}">${name}</button>`;
    return `<div class="finding">
      ${jump ? action('finding', '<span>' + body + '</span>' + icon('arrow')) : '<div>' + body + '</div>'}
      ${patch ? action('fix-color', icon('check') + (item.pair === 'Button text' ? 'Fix label contrast'
        : 'Use ' + escape(Object.values(patch)[0].toUpperCase()))) : ''}
      ${decorative ? action('decorative', 'Mark as decorative') : ''}
      ${item.accent ? action('fix-accent', 'Edit accent color') : ''}
      ${palette ? action('fix-palette', 'Edit design color ' + escape(palette)) : ''}
    </div>`;
  }

  function summary(report) {
    if (report.blocked) return 'Fix before export';
    if (report.count) return report.count + ' to review';
    return report.items.some(f => f.group === 'supply') ? 'Check send data' : 'No issues found';
  }

  function paint(node, report, pack, state, sectionName) {
    const { items, bytes, originalBytes, blocked } = report;
    const saved = new Map([...node.querySelectorAll('details')].map(d => [d.dataset.group, d.open]));
    const active = node.contains(document.activeElement) ? document.activeElement.closest('details')?.dataset.group : null;
    const big = bytes > EmailChecks.warningBytes;
    const format = bytes => bytes.toLocaleString('en-US') + ' bytes';
    const groups = Object.entries(titles).map(([group, title]) => {
      const match = items.flatMap((f, index) => f.group === group ? [row(f, index, sectionName)] : []);
      if (!match.length) return '';
      const open = saved.get(group) ?? (group === 'block' || match.length <= 3);
      return `<details data-group="${group}" ${open ? 'open' : ''}>
        <summary>${title}<b>${match.length}</b>${icon('down')}</summary>${match.join('')}</details>`;
    }).join('');
    if (report.imagesOnly) {
      node.innerHTML = groups + '<p class="hint">Switch to Template to review email content.</p>';
      return;
    }
    const scope = blocked ? 'Source HTML' : 'HTML';
    node.innerHTML = `<div class="check-size ${big ? 'large' : ''}">
      <div><strong role="status">${summary(report)}</strong><span>${scope} · ${(bytes / 1000).toFixed(1)} kB</span></div>
      <div class="size-track"><span style="width:${Math.min(100, bytes / 850)}%"></span></div>
      <small>${format(bytes)} · Warning at 85 kB</small>
      ${pack.sections && state.order.length > 1 ? `<details data-group="sizes">
        <summary>Size by section${icon('down')}</summary><div></div></details>` : ''}
      </div>${groups}
      <p class="hint">Checks run locally. Open Preview to check original design colors. URLs are checked for format only. Size can change after hosting and tracking. Test the final email in real inboxes.</p>`;
    const sizes = node.querySelector('[data-group="sizes"]');
    if (sizes) {
      sizes.ontoggle = () => {
        if (!sizes.open) return;
        const rows = EmailChecks.breakdown(pack, state, originalBytes);
        sizes.querySelector('div').innerHTML = '<small>Source HTML removed with each section</small>' +
          rows.map(({ section, bytes }) => `<button data-action="size-section" data-value="${section}">
            <span>${escape(sectionName(section))}</span><b>${format(bytes)}</b></button>`).join('');
      };
      sizes.open = saved.get('sizes') || false;
    }
    if (active) node.querySelector('[data-group="' + active + '"] summary')?.focus({ preventScroll: true });
  }

  function delivery(node, report, open) {
    const { blocked, items } = report;
    node.classList.toggle('blocked', blocked);
    const title = blocked ? items.find(f => f.group === 'block').title : summary(report);
    node.innerHTML = `<button type="button">${icon('check')}<span>Smart Checks · ${escape(title)}</span>${icon('arrow')}</button>`;
    node.querySelector('button').onclick = open;
  }
  globalThis.EmailChecksUI = { picker, paint, summary, delivery };
})();
