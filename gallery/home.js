// The home screen reads only metadata until someone chooses a draft.
(() => {
  'use strict';
  const { icon } = EmailUI;
  const { escape } = EmailCore;
  const root = document.getElementById('home');

  function templateName(id) {
    if (id === 'account') return 'Account kit';
    if (id === 'blank') return 'Blank email';
    return EmailCatalog.find(row => String(row.id) === id)?.name;
  }

  function open() {
    root.innerHTML = `
      <div class="home-heading">
        <div>
          <h1>Email Workbench<span>.</span></h1>
          <p>Start a new email or return to a draft.</p>
        </div>
        <button id="home-upload" title="Open a .workbench.json file">${icon('upload')} Open draft</button>
        <input id="home-file" type="file" accept=".json,application/json" hidden>
      </div>
      <div class="home-start">
        <button id="home-blank">
          <span class="home-art" aria-hidden="true">
            <span class="home-sheet"><span>${icon('plus')}</span></span>
          </span>
          <span class="home-choice"><strong>New blank email</strong>Build your own layout with blocks.</span>${icon('arrow')}
        </button>
        <a id="home-gallery" href="#gallery">
          <span class="home-art" aria-hidden="true">
            <img src="screenshots/41.jpg" alt=""><img src="screenshots/38.jpg" alt=""><img src="screenshots/46.jpg" alt="">
          </span>
          <span class="home-choice"><strong>Browse templates</strong>Customize one of ${EmailCatalog.length} designs.</span>${icon('arrow')}
        </a>
        <a id="home-kit" href="#workbench">
          <span class="home-art" aria-hidden="true">
            <span class="home-stack">
              <span>${icon('check')} Confirm email</span>
              <span>${icon('link')} Magic link</span>
              <span>${icon('reset')} Reset password</span>
            </span>
          </span>
          <span class="home-choice"><strong>Account kit</strong>Style three matching account emails.</span>${icon('arrow')}
        </a>
      </div>
      <p role="alert" id="home-error"></p>
      <div class="home-saves">
        <section aria-labelledby="recent-title">
          <h2 id="recent-title">Recent autosaves</h2>
          <div id="home-recent" aria-busy="true">Loading…</div>
        </section>
        <section aria-labelledby="projects-title">
          <h2 id="projects-title">Saved projects</h2>
          <div id="home-projects" aria-busy="true">Loading…</div>
        </section>
      </div>
      <p class="home-local">${icon('desktop')}<span>Saved in this browser on this site. Use <strong>Send &amp; export → Save draft</strong> in the editor to keep a backup.</span></p>`;

    const $ = id => root.querySelector('#home-' + id);
    const file = $('file'), error = $('error');
    const active = () => file.isConnected && !root.hidden && location.hash === '#studio';
    let busy = false;
    async function run(button, task, message) {
      if (busy || !active()) return;
      busy = button.disabled = true;
      error.textContent = '';
      try {
        await task();
      } catch {
        if (active()) {
          error.textContent = message;
          error.scrollIntoView({ block: 'nearest' });
        }
      } finally {
        busy = button.disabled = false;
      }
    }

    async function resume(draft, row) {
      if (!active()) return;
      if (!templateName(draft?.id) || (row && row.template !== draft.id)) throw new Error('Unsupported template');
      const pack = await EmailUI.load(draft.id);
      if (active()) return EmailWorkbench.resume(pack, EmailDelivery.restore(pack, draft), row);
    }
    $('blank').onclick = () => run($('blank'), () => EmailWorkbench.startBlank(), 'Could not open a blank email. Try reloading this page.');
    $('upload').onclick = () => { if (!busy) file.click(); };
    file.onchange = () => {
      const source = file.files[0];
      file.value = '';
      if (!source) return;
      run($('upload'), async () => {
        if (source.size > EmailDelivery.maxBytes) throw new Error('Large file');
        await resume(JSON.parse(await source.text()));
      }, 'Choose a compatible Workbench draft (.workbench.json) up to 16 MiB. Only open files you trust.');
    };

    async function saved(recent) {
      const panel = $(recent ? 'recent' : 'projects');
      const store = recent ? globalThis.EmailRecovery : globalThis.EmailLibrary;
      const noun = recent ? 'autosave' : 'project';
      let rows, expanded = false;
      try {
        if (recent) await EmailRecovery.flush();
        rows = await store.list();
      } catch {
        panel.textContent = recent ? 'Autosaves are unavailable in this browser. Download a draft before leaving the editor.'
          : 'Projects are unavailable. Allow storage for this site and try again.';
        return;
      } finally { panel.setAttribute('aria-busy', 'false'); }
      if (!active()) return;

      function render() {
        if (!rows.length) {
          panel.innerHTML = `<div class="home-empty">${icon(recent ? 'edit' : 'folder')}
            <p>${recent ? 'Edit an email to see your recent drafts here.'
              : 'Choose Projects → Save new in the editor to keep a named copy.'}</p></div>`;
          return;
        }
        const visible = expanded ? rows : rows.slice(0, 4);
        panel.innerHTML = '<ul>' + visible.map((row, i) => {
          const label = escape(templateName(row.template) || 'Unknown design');
          const title = escape(row.name || 'Untitled email');
          const date = new Date(row.updated).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'medium' });
          const detail = `${label} · ${escape(date)}`;
          return `<li>
            <button data-home-open="${i}" title="${title}" aria-label="${recent ? 'Resume' : 'Open'} ${title}, ${detail}">
              <span class="home-symbol">${icon(recent ? 'text' : 'folder')}</span>
              <span class="home-summary"><strong>${title}</strong>${detail}</span>
              ${icon('arrow')}
            </button>
            ${recent ? `<button class="icon" data-home-delete="${i}" aria-label="Delete autosave ${title}, ${detail}" title="Delete autosave">${icon('remove')}</button>` : ''}
          </li>`;
        }).join('') + '</ul>' + (rows.length > 4 ? `<button class="home-more" aria-expanded="${expanded}">
          ${expanded ? 'Show fewer' : 'Show all ' + rows.length + ' ' + noun + 's'} ${icon(expanded ? 'up' : 'down')}</button>` : '');
      }
      render();
      panel.onclick = event => {
        const button = event.target.closest('button');
        if (!button || busy) return;
        if (button.classList.contains('home-more')) {
          expanded = !expanded;
          render();
          panel.querySelector('.home-more').focus();
          return;
        }
        const { homeOpen, homeDelete } = button.dataset;
        const row = rows[homeOpen ?? homeDelete];
        if (homeOpen !== undefined) {
          run(button, async () => resume(await store.read(row), recent ? row : undefined),
            'Could not open this ' + noun + '. It may have changed in another tab or use an older design. Refresh and try again.');
        } else if (recent && confirm('Delete the autosave “' + (row.name || 'Untitled email') + '” from this browser? This cannot be undone.')) {
          run(button, async () => {
            await EmailRecovery.remove(row);
            if (!active()) return;
            rows.splice(Number(homeDelete), 1);
            render();
            const index = Math.min(Number(homeDelete), rows.length - 1);
            (panel.querySelector('[data-home-open="' + index + '"]') || $('blank')).focus();
            EmailUI.notice('Autosave deleted.');
          }, 'Could not delete the autosave. Refresh and try again.');
        }
      };
    }
    saved(true);
    saved(false);
  }

  function close() { root.replaceChildren(); }
  globalThis.EmailHome = { open, close };
})();
