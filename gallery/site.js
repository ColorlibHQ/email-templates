(() => {
  'use strict';
  const $ = id => document.getElementById(id);
  const { icon, load, preview, filename, download, notice } = EmailUI;
  const modal = $('preview');
  const frame = modal.querySelector('iframe');
  const categories = ['All templates', ...new Set(EmailCatalog.map(t => t.category))];
  const featured = [45, 46, 47, 48, 41, 42, 43, 44, 37, 38, 39, 40, 33, 34, 36, 35, 29, 32, 30, 31, 25, 5, 28, 27, 26, 6, 21, 1, 24, 22, 3, 10, 23, 12, 4, 20];
  const rank = id => featured.includes(id) ? featured.indexOf(id) : featured.length + id;
  const orders = {
    featured: (a, b) => rank(a.id) - rank(b.id),
    id: (a, b) => a.id - b.id,
    new: (a, b) => b.id - a.id,
    name: (a, b) => a.name.localeCompare(b.name),
  };
  let category = categories[0];
  let routeVersion = 0;
  let lastScroll = 0;
  let previousFocus;
  let previewId;
  document.querySelectorAll('[data-icon]').forEach(node => { node.innerHTML = icon(node.dataset.icon); });
  $('categories').innerHTML = categories.map((name, i) =>
    '<button data-cat="' + i + '">' + name + (i ? '' : ' <span>' + EmailCatalog.length + '</span>') + '</button>').join('');

  function renderGallery() {
    const query = $('search').value.toLowerCase().trim().split(/\s+/);
    const results = EmailCatalog.filter(t => {
      const text = [t.name, t.purpose, t.category, ...t.tags, String(t.id).padStart(2, '0')].join(' ').toLowerCase();
      return (category === categories[0] || category === t.category) && query.every(q => text.includes(q));
    }).sort(orders[$('sort').value]);
    for (const button of $('categories').children) {
      button.setAttribute('aria-pressed', categories[button.dataset.cat] === category);
    }
    $('found').textContent = results.length + ' matching templates';
    $('empty').hidden = results.length > 0;
    $('cards').innerHTML = results.map(({ id, name, purpose, category, accent }, index) => `
      <article class="card" style="--accent:${accent}">
        <a class="shot" href="#preview/${id}" aria-label="Preview ${name}">
          <img width="600" height="800" loading="${index < 6 ? 'eager' : 'lazy'}" src="screenshots/${String(id).padStart(2, '0')}.jpg" alt="${name} email">
          <span class="view">${icon('eye')} Preview</span>
        </a>
        <div class="card-body">
          <div class="card-title"><h2><a href="#preview/${id}">${name}</a></h2><small>${category}</small></div>
          <p>${purpose}</p>
          <div class="card-actions">
            <a class="custom" href="#edit/${id}" aria-label="Customize ${name}">${icon('edit')}Customize</a>
            <button data-zip="${id}" aria-label="Download ${name} ZIP">${icon('download')}Download ZIP</button>
          </div>
        </div>
      </article>`).join('');
  }

  async function getZip(id, button) {
    button.disabled = true;
    try {
      const pack = await load(id);
      const files = EmailCore.files(pack, EmailCore.draft(pack), EmailPacks.common);
      download(filename(id) + '.zip', EmailZip.create(files));
    } catch (error) {
      notice(error.message);
    } finally { button.disabled = false; }
  }

  $('categories').onclick = event => {
    const button = event.target.closest('button');
    if (button) { category = categories[button.dataset.cat]; renderGallery(); }
  };
  $('cards').onclick = event => {
    const button = event.target.closest('[data-zip]');
    if (button) getZip(button.dataset.zip, button);
    if (event.target.closest('a')) {
      lastScroll = window.scrollY;
      previousFocus = event.target.closest('a');
    }
  };
  $('sort').onchange = $('search').oninput = renderGallery;
  $('clear').onclick = () => {
    $('search').value = '';
    category = categories[0];
    renderGallery();
    $('search').focus();
  };
  document.addEventListener('keydown', event => {
    if (event.key === '/' && !$('library').hidden && !modal.open && !event.target.matches('input, textarea, select')) {
      event.preventDefault();
      $('search').focus();
    }
  });
  function screen(value) {
    frame.classList.toggle('phone', value === 'mobile');
    modal.querySelectorAll('[data-width]').forEach(b => b.setAttribute('aria-pressed', b.dataset.width === value));
  }
  modal.querySelector('.segments').onclick = event => {
    const width = event.target.closest('button')?.dataset.width;
    if (width) screen(width);
  };
  function dismiss() {
    history.replaceState(null, '', '#gallery');
    route();
  }
  modal.oncancel = event => { event.preventDefault(); dismiss(); };
  $('close').onclick = dismiss;
  modal.onclick = event => { if (event.target === modal) dismiss(); };
  $('preview-zip').onclick = () => getZip(previewId, $('preview-zip'));
  $('customize').onclick = event => {
    event.preventDefault();
    history.replaceState(null, '', '#edit/' + previewId);
    route();
  };

  async function route() {
    const version = ++routeVersion;
    const [, action, param] = location.hash.match(/^#(edit|preview)\/(\d+)$/) || [];
    const meta = EmailCatalog.find(row => row.id === Number(param));
    const kit = location.hash === '#workbench';
    const blank = location.hash === '#edit/blank';
    const studio = location.hash === '#studio';
    const editing = kit || blank || (meta && action === 'edit');
    const wasEditing = !$('bench').hidden;
    const wasStudio = !$('home').hidden;
    if (modal.open) { modal.close(); frame.removeAttribute('srcdoc'); }
    if (wasEditing) EmailWorkbench.close();
    if (wasStudio) EmailHome.close();
    if ((editing || studio) && !wasEditing && !wasStudio) lastScroll = window.scrollY;
    $('library').hidden = Boolean(editing || studio);
    $('bench').hidden = !editing;
    $('home').hidden = !studio;
    document.body.classList.toggle('editing', Boolean(editing));
    $('browse').setAttribute('aria-current', editing || studio ? 'false' : 'page');
    $('bench-link').setAttribute('aria-current', editing || studio ? 'page' : 'false');
    if (studio) {
      document.title = 'Email Workbench · Colorlib';
      window.scrollTo(0, 0);
      EmailHome.open();
      return;
    }
    document.title = editing ? (kit ? 'Account kit' : blank ? 'Blank email' : meta.name) + ' · Email Workbench' : 'Free HTML email templates · Colorlib';
    if (!editing && !meta) {
      if (previousFocus?.isConnected) previousFocus.focus({ preventScroll: true });
      if (wasEditing || wasStudio) window.scrollTo(0, lastScroll);
      return;
    }
    if (editing) {
      window.scrollTo(0, 0);
      $('bench').textContent = 'Opening Email Workbench…';
    }
    try {
      const pack = await load(kit ? 'account' : blank ? 'blank' : meta.id);
      if (version !== routeVersion) return;
      if (editing) {
        await EmailWorkbench.open(pack, kit);
      } else {
        previewId = meta.id;
        $('preview-title').textContent = meta.name + ' · ' + meta.purpose;
        $('customize').href = '#edit/' + meta.id;
        screen('desktop');
        frame.srcdoc = preview(EmailCore.render(pack, EmailCore.draft(pack), true).html, pack);
        modal.showModal();
      }
    } catch (error) {
      if (version !== routeVersion) return;
      console.error(error);
      notice(error.message);
      dismiss();
    }
  }

  history.scrollRestoration = 'manual';
  window.addEventListener('hashchange', route);
  renderGallery();
  route();
})();
