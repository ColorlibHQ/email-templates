// An autosave belongs to the current editing session. A template ID alone is
// never permission to replace a different tab's draft or a named project.
(() => {
  'use strict';
  const sessions = new Map(), writes = new Set();
  const key = id => 'colorlib-email-v1-' + id;
  const store = (...args) => EmailLibrary.store('recovery', ...args);
  const read = row => store('open', row);
  const list = async () => (await store('list')).sort((a, b) => b.updated - a.updated || b.id - a.id);
  function cached(id) {
    try { return JSON.parse(sessionStorage.getItem(key(id))); }
    catch { return null; }
  }

  function start(template, row) {
    const id = String(template);
    const previous = sessions.get(id);
    if (previous) drain(previous);
    sessions.set(id, { id, row, restored: !!row });
  }

  async function remove(row) {
    await store('delete', row);
    const id = row.template;
    const active = sessions.get(id)?.row || cached(id)?.row;
    if (active?.id !== row.id) return;
    sessions.delete(id);
    try { sessionStorage.removeItem(key(id)); } catch { /* optional tab storage */ }
    globalThis.EmailWorkbench?.forget(id);
  }

  // The legacy snapshot keeps immediate refresh recovery. Once an image is
  // durable, keep just its row reference in the tab instead of serializing
  // megabytes of base64 on each keystroke.
  function cache(session, project, pending) {
    const { state, message, layout } = project;
    const { row, id, saved } = session;
    const files = Object.entries(state.uploads || {});
    const compact = row && files.length && files.length === Object.keys(saved?.uploads || {}).length &&
      files.every(([i, file]) => saved.uploads[i]?.data === file.data && saved.uploads[i].path === file.path);
    if (!compact && files.reduce((total, [, file]) => total + file.data.length, 0) > 5 * 1024 * 1024) return false;
    try {
      sessionStorage.setItem(key(id), JSON.stringify({
        signature: layout, state: compact ? { ...state, uploads: null } : state, message, row, pending,
      }));
      return true;
    } catch { return false; } // Leave the last successful snapshot intact.
  }

  async function resume(pack, current) {
    const id = String(pack.id ?? 'account');
    const snapshot = cached(id);
    if (!snapshot?.state) return;
    try {
      const { state, row, message, signature } = snapshot;
      if (row && row.template !== id) return;
      // Clean snapshots follow the durable copy. A second tab may have
      // updated or deleted it. A pending edit, on the other hand, is newer
      // than this tab's last commit and must keep its original revision.
      if (row && !snapshot.pending) {
        let latest;
        try {
          latest = (await list()).find(item => item.id === row.id && item.template === id);
          if (!latest) return;
        } catch { snapshot.pending = true; } // Try to save the inline snapshot again.
        if (latest) {
          const restored = EmailDelivery.restore(pack, await read(latest));
          if (!current()) return;
          start(id, latest);
          return restored;
        }
      }
      const compact = state.uploads === null;
      if (compact) state.uploads = (await read(row)).state.uploads;
      const project = EmailDelivery.project(pack, state, message);
      if (signature !== project.layout) return;
      const data = EmailDelivery.restore(pack, project);
      if (!current()) return;
      start(id, row);
      const session = sessions.get(id);
      session.restored = false;
      if (compact) session.saved = data.state;
      return data;
    } catch { /* Missing, outdated or incompatible. Keep the saved row available in Home. */ }
  }

  function describe(session) {
    if (!session.label?.isConnected || sessions.get(session.id) !== session) return;
    const { label, failed, tab, current, row } = session;
    label.textContent = failed ? 'Not saved' : session.pending || session.saving ? 'Saving…'
      : row ? 'Saved locally' : 'Not edited';
    label.title = row ? 'Automatic recovery on this device. Named projects are separate snapshots.' : '';
    let warning = document.getElementById('recovery-warning');
    if (!failed && tab !== false) {
      warning?.remove();
      return;
    }
    if (!warning) {
      warning = document.createElement('div');
      warning.id = 'recovery-warning';
      warning.setAttribute('role', 'alert');
      warning.innerHTML = '<span></span><button type="button">Download draft</button>';
      label.closest('.bar').after(warning);
    }
    warning.firstChild.textContent = failed
      ? 'Autosave failed. Download a copy before leaving.'
      : 'Tab recovery unavailable. Reopen this draft from Home.';
    const button = warning.querySelector('button');
    button.onclick = () => {
      const json = JSON.stringify(current);
      if (new Blob([json]).size > EmailDelivery.maxBytes) {
        warning.firstChild.textContent = 'Over 16 MiB. Remove images for a draft backup or download the source ZIP.';
        return;
      }
      EmailUI.download(current.id + '.workbench.json', json, 'application/json');
    };
  }

  async function write(session, project) {
    const { state, message } = EmailDelivery.restore(session.pack, project);
    const subject = project.id === 'account'
      ? state.messages[message].subject.replaceAll('[brand]', () => state.brand)
      : EmailCore.valueOf(session.pack, state, 0);
    const entry = {
      mode: 'recovery', template: project.id, updated: Date.now(),
      name: subject.trim().slice(0, 120) || session.pack.name || 'Account kit',
    };
    const previous = session.row;
    if (previous) {
      try {
        const next = { ...entry, id: previous.id, revision: previous.revision + 1 };
        await store('autosave', previous, next, project);
        return next;
      } catch (error) {
        // Another tab saved or deleted this row. Fork instead of overwriting.
        if (error.message !== 'conflict') throw error;
      }
    }
    const next = { ...entry, revision: 1 };
    const id = await store('autosave', null, next, project);
    return { ...next, id };
  }

  // Serialize writes per editing session. Opening a new draft while one
  // finishes must not change its status or replace the new tab snapshot.
  function drain(session) {
    clearTimeout(session.timer);
    if (session.saving || !session.pending) return;
    session.saving = true;
    const job = (async () => {
      while (session.pending) {
        const project = session.pending;
        session.pending = null;
        try {
          session.row = await write(session, project);
          session.saved = project.state;
          session.failed = false;
          if (sessions.get(session.id) === session) {
            session.tab = cache(session, session.current, !!session.pending);
          }
        } catch { session.failed = true; }
      }
      session.saving = false;
      describe(session);
    })();
    writes.add(job);
    job.finally(() => writes.delete(job));
  }

  function unedited(state, initial) {
    // Palette and style overrides only exist on edited drafts. Comparing
    // just the initial fields would silently discard a color-only edit.
    return Object.keys(state).length === Object.keys(initial).length &&
      Object.entries(initial).every(([k, v]) => JSON.stringify(state[k]) === JSON.stringify(v));
  }

  function save(pack, state, message, fresh) {
    const project = EmailDelivery.project(pack, state, message);
    const { id } = project;
    if (!sessions.has(id)) start(id);
    const session = sessions.get(id);
    session.label = document.getElementById('save-state');
    session.pack = pack;
    if (session.current?.state === state && session.current.message === message) {
      describe(session);
      return;
    }
    session.current = project;
    if (session.restored) {
      session.restored = false;
      session.saved = state;
      session.tab = cache(session, project, false);
    } else if (!session.row && !session.saving && !Object.keys(state.uploads || {}).length && unedited(state, fresh())) {
      clearTimeout(session.timer);
      session.pending = null;
      session.failed = false;
      session.tab = undefined;
      if (message) cache(session, project, false);
      else try { sessionStorage.removeItem(key(id)); } catch { /* unedited */ }
    } else {
      session.pending = project;
      const savedInTab = cache(session, project, true);
      clearTimeout(session.timer);
      if (savedInTab) session.timer = setTimeout(() => drain(session), 180);
      else drain(session);
    }
    describe(session);
  }

  function flush() {
    sessions.forEach(drain);
    return Promise.all([...writes]);
  }
  window.addEventListener('pagehide', flush);
  document.addEventListener('visibilitychange', () => { if (document.hidden) flush(); });
  globalThis.EmailRecovery = { start, resume, save, flush, list, read, remove };
})();
