(() => {
  'use strict';
  const paths = {
    heading: 'M5 5v14M19 5v14M5 12h14',
    divider: 'M3 12h18',
    article: 'M4 4h16v16H4zM8 8h8M8 12h8M8 16h4',
    search: 'M20.5 20.5 16 16M18 10.5a7.5 7.5 0 1 1-15 0 7.5 7.5 0 1 1 15 0',
    sort: 'M4 6h16M4 12h11M4 18h6',
    down: 'm6 9 6 6 6-6', up: 'm6 15 6-6 6 6',
    arrow: 'M4 12h16m-7-7 7 7-7 7',
    back: 'M20 12H4m7-7-7 7 7 7',
    send: 'M21 3 10 14m11-11-7 18-4-7-7-4 18-7Z',
    cloud: 'M6 18a4 4 0 0 1-.2-8A6.3 6.3 0 0 1 18 9a4.5 4.5 0 0 1 0 9Z',
    upload: 'M12 16V4m-5 5 5-5 5 5M4 15v5h16v-5',
    download: 'M12 3v12m-5-5 5 5 5-5M4 15v5h16v-5',
    edit: 'M4 7h3m4 0h9M4 17h9m4 0h3M11 7a2 2 0 1 0-4 0 2 2 0 1 0 4 0M17 17a2 2 0 1 0-4 0 2 2 0 1 0 4 0',
    desktop: 'M3 4h18v13H3zM12 17v4m-5 0h10',
    mobile: 'M6 4q0-2 2-2h8q2 0 2 2v16q0 2-2 2H8q-2 0-2-2zM11 19h2',
    close: 'M6 6l12 12M6 18 18 6',
    eye: 'M2 12Q12 -4 22 12 12 28 2 12ZM15 12a3 3 0 1 1-6 0 3 3 0 1 1 6 0',
    hide: 'm3 3 18 18M6 7Q4 9 2 12q5 8 13 6M10 5q6-2 12 7l-3 4',
    undo: 'M4 5v6h6M4 11q6-7 12-4c6 3 4 12-3 12H9',
    redo: 'M20 5v6h-6M20 11q-6-7-12-4c-6 3-4 12 3 12h4',
    copy: 'M9 9h12v12H9zM5 15H3V3h12v2',
    reset: 'M3 4v6h6M3 10a9 9 0 1 1 1 7',
    check: 'm5 12 4 4L19 6',
    expand: 'M8 3H3v5m13-5h5v5M3 16v5h5m8 0h5v-5',
    folder: 'M3 6a2 2 0 0 1 2-2h5l3 3h6a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2zM3 10h18',
    plus: 'M12 5v14M5 12h14',
    remove: 'M4 6h16M9 6V3h6v3M6 6l1 15h10l1-15M10 10v7m4-7v7',
    grip: 'M9 5h.2M15 5h.2M9 12h.2M15 12h.2M9 19h.2M15 19h.2',
    picture: 'M3 4h18v16H3zM3 16l5-5 5 5 3-3 5 5M16 7a1.5 1.5 0 1 0 .1 0',
    text: 'M4 5h16M4 10h16M4 15h16M4 20h10',
    link: 'M9 15l6-6m-4-2 2-2a4.25 4.25 0 0 1 6 6l-2 2m-4 4-2 2a4.25 4.25 0 0 1-6-6l2-2',
  };
  function icon(name) {
    return '<svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.85" stroke-linecap="round" stroke-linejoin="round"><path d="' + paths[name] + '"/></svg>';
  }

  let timer;
  function notice(text) {
    const node = document.getElementById('notice');
    node.textContent = text;
    clearTimeout(timer);
    timer = setTimeout(() => { node.textContent = ''; }, 4300);
  }

  function download(name, content, type = 'text/plain') {
    const blob = content instanceof Blob ? content : new Blob([content], { type: type + ';charset=utf-8' });
    const link = document.createElement('a');
    link.href = URL.createObjectURL(blob);
    link.download = name;
    document.body.append(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(link.href), 30000);
  }

  const pending = new Map();
  function load(id) {
    if (id !== 'account' && id !== 'blank' && !EmailCatalog.some(t => String(t.id) === String(id))) throw new Error('Unknown template');
    if (EmailPacks[id]) return Promise.resolve(EmailPacks[id]);
    if (pending.has(id)) return pending.get(id);
    const promise = new Promise((resolve, reject) => {
      const script = document.createElement('script');
      script.src = 'gallery/packs/' + id + '.js';
      script.onload = () => EmailPacks[id] ? resolve(EmailPacks[id]) : reject(new Error('Invalid template'));
      script.onerror = () => reject(new Error('Could not load template. Check gallery/packs or run npm run build.'));
      document.head.append(script);
    }).finally(() => pending.delete(id));
    pending.set(id, promise);
    return promise;
  }

  const filename = id => 'template-' + String(id).padStart(2, '0');
  // Keep the viewport, sample links and local image paths out of exported HTML.
  // Never run scripts or load third-party fonts in an editor preview.
  function preview(html, pack, uploads = {}) {
    const sources = new Map();
    for (const [path, data] of Object.entries({ ...EmailPacks.blank?.assets, ...pack.assets })) {
      sources.set(path, 'data:image/' + (path.endsWith('.png') ? 'png' : 'jpeg') + ';base64,' + data);
    }
    for (const file of Object.values(uploads)) sources.set(file.path, 'data:' + file.type + ';base64,' + file.data);
    const policy = "default-src 'none'; img-src data: https: http:; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'";
    return html
      .replace(/<link\b[^>]*>|@import\s+url\([^)]*\);/gi, '')
      .replace(/<a\b[^>]*>/gi, tag => tag.replace(/ href="[^"]*"/g, ''))
      .replace(/(?<=["'(])images\/[\w.-]+/g, name => sources.get(name) || name)
      .replace('<head>', '<head><meta http-equiv="Content-Security-Policy" content="' + policy + '"><meta name="referrer" content="no-referrer">');
  }

  globalThis.EmailUI = { icon, notice, download, load, filename, preview };
})();
