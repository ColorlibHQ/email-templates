// Static exports work offline. Only the local server injects settings and a
// per-process request token. Never probe localhost from the hosted gallery.
(() => {
  'use strict';
  const { escape } = EmailCore;
  const { download, icon } = EmailUI;
  const { maxBytes, transactional, prepare } = EmailDelivery;
  const settings = document.querySelector('meta[name="local-workbench"]');
  const local = settings && JSON.parse(atob(settings.content));
  const help = 'https://github.com/ColorlibHQ/email-templates#send-a-test-email';

  function exportWorker(pack, project) {
    const { state } = project;
    const files = project.id === 'account'
      ? AccountKit.files(state.messages, { ...state, destination: 'cloudflare' }, pack)
      : WorkerExport.files([prepare(pack, state, 0, true)], EmailPacks.common.license);
    download('cloudflare-' + project.id + '.zip', EmailZip.create(files));
  }

  function open({ pack, project, subject, checkFor, review, imageCount, onImport, onImages }) {
    const kit = project.id === 'account';
    const allowed = transactional(project.id);
    const dialog = document.createElement('dialog');
    dialog.id = 'delivery';
    dialog.setAttribute('aria-labelledby', 'delivery-title');
    dialog.innerHTML = `
      <div class="preview-header">
        <h2 id="delivery-title">Send &amp; export</h2>
        <button class="icon" id="dismiss" aria-label="Close">${icon('close')}</button>
      </div>
      <div class="delivery-tabs">
        <button id="export-tab" aria-controls="exports" aria-pressed="true">Test &amp; download</button>
        <button id="platform-tab" aria-controls="platforms" aria-pressed="false" title="Save to Plunk, listmonk or Mautic">Platforms</button>
      </div>
      <div class="delivery-body" id="exports">
        <section>
          <h3>${icon('send')} Send a test</h3>
          <p id="test-subject">${escape(subject || 'Missing subject')}</p>
          ${kit ? '<p>Tests use the selected message with a sample link.</p>' : ''}
          ${pack.otpSection != null ? '<p>Tests use a sample verification code. The Worker requires otp_code from your app.</p>' : ''}
          ${imageCount ? '<p>Local images will be attached inline (' + imageCount + ').</p>' : ''}
          <div class="segments" role="group" aria-label="Test delivery">
            <button data-provider="mailpit">Mailpit</button>
            <button data-provider="smtp">SMTP</button>
            <button data-provider="cloudflare">Cloudflare</button>
          </div>
          <div class="delivery-info">
            <p id="transport-hint"></p>
            <div id="route-info"></div>
            <div id="setup">
              <p>Start the local sender in the repository. Open its URL and import your saved draft.</p>
              <code>npm ci --omit=dev &amp;&amp; npm run workbench</code>
            </div>
            <a href="${help}" target="_blank" rel="noopener noreferrer">Setup instructions ↗</a>
          </div>
          <div class="delivery-check" id="test-checks"></div>
          <button id="send-test" class="primary" hidden></button>
          <p role="status" id="test-result"></p>
        </section>
        ${allowed ? `<section>
          <h3>${icon('cloud')} Cloudflare Workers</h3>
          <p>${kit ? 'All three account emails' : 'Your edited template'} in a ready-to-configure Worker with HTML, plain text and setup instructions. Transactional use only.</p>
          <div class="delivery-check" id="worker-checks"></div>
          <button id="worker-download">${icon('download')} Download Worker ZIP</button>
        </section>` : ''}
        <section>
          <h3>Workbench draft</h3>
          <p>Move your edits and uploaded images between browsers. Only open drafts you trust.</p>
          <div class="draft-actions">
            <button id="save-draft">${icon('download')} Save draft</button>
            <button id="open-draft">${icon('upload')} Open draft</button>
            <input id="draft-file" type="file" accept=".json,application/json" hidden>
          </div>
        </section>
      </div>
      <div class="delivery-body" id="platforms" hidden></div>
      <p role="alert" id="delivery-error"></p>`;
    document.getElementById('bench').append(dialog);
    const $ = id => dialog.querySelector('#' + id);
    const send = $('send-test'), result = $('test-result');
    const buttons = [...dialog.querySelectorAll('[data-provider]')];
    const descriptions = {
      mailpit: 'Capture a message on this computer with Mailpit running on port 1025.',
      smtp: 'Send one test email over an encrypted SMTP connection using your own server.',
      cloudflare: 'Use an onboarded domain. Workers Free requires a verified destination address.',
    };
    function check(node, destination, operation = 'template') {
      const report = checkFor(destination, operation);
      EmailChecksUI.delivery(node, report, () => {
        dialog.close();
        review(destination, operation);
      });
      return report.blocked;
    }
    let provider;
    function select(id) {
      provider = id;
      const config = local?.options[id];
      const restricted = id === 'cloudflare' && !allowed;
      for (const b of buttons) b.setAttribute('aria-pressed', b.dataset.provider === id);
      result.textContent = '';
      $('route-info').replaceChildren();
      $('transport-hint').textContent = restricted ? 'Cloudflare only supports transactional email. Try the account kit or a transactional template.' : descriptions[id];
      $('setup').hidden = !!local || restricted;
      send.hidden = !config?.ready || restricted;
      $('test-checks').hidden = restricted;
      send.disabled = restricted || check($('test-checks'), id);
      if (!config || restricted) return;
      if (!config.ready) {
        $('route-info').textContent = config.hint + ' Copy workbench.env.example outside the repository, fill in your settings and restart with the private file.';
        const command = document.createElement('code');
        command.textContent = 'npm run workbench -- /path/to/private.env';
        $('route-info').append(command);
        return;
      }
      $('route-info').innerHTML = `<dl><dt>From</dt><dd>${escape(config.from)}</dd><dt>To</dt><dd>${escape(config.to)}</dd></dl>`;
      send.innerHTML = icon('send') + (id === 'mailpit' ? 'Send to Mailpit' : 'Send one test email');
    }
    function error(e) {
      $('delivery-error').textContent = e.message;
      $('delivery-error').scrollIntoView({ block: 'nearest' });
    }
    buttons.forEach(b => b.onclick = () => select(b.dataset.provider));
    select(kit && project.state.destination === 'cloudflare' ? 'cloudflare' : 'mailpit');
    send.onclick = async () => {
      if (!local?.options[provider]?.ready || send.hidden) return;
      const body = JSON.stringify({ provider, project });
      for (const b of [...buttons, send]) b.disabled = true;
      result.className = '';
      result.textContent = 'Sending…';
      try {
        if (new Blob([body]).size > maxBytes) throw new Error('Draft exceeds 16 MiB. Use smaller images.');
        prepare(pack, project.state, project.message);
        const response = await fetch('/api/test', {
          method: 'POST', redirect: 'error', body,
          headers: { 'Content-Type': 'application/json', 'X-Workbench-Token': local.token },
        });
        const { message } = await response.json();
        if (!response.ok) throw new Error(message);
        result.className = 'ok';
        result.textContent = message;
        if (provider === 'mailpit') {
          const inbox = document.createElement('a');
          inbox.href = 'http://127.0.0.1:8025/';
          inbox.target = '_blank';
          inbox.rel = 'noopener noreferrer';
          inbox.textContent = 'Open Mailpit ↗';
          result.append(' ', inbox);
        }
      } catch (e) {
        result.className = 'problem';
        result.textContent = e instanceof TypeError || e instanceof SyntaxError
          ? 'Delivery unconfirmed. Check the local server and inbox before retrying.' : e.message;
        send.disabled = false;
      } finally {
        for (const b of buttons) b.disabled = false;
      }
    };
    if (allowed) $('worker-download').disabled = check($('worker-checks'), 'worker');
    if (allowed) $('worker-download').onclick = () => {
      try { exportWorker(pack, project); } catch (e) { error(e); }
    };
    $('save-draft').onclick = () => {
      const data = JSON.stringify(project);
      if (new Blob([data]).size > maxBytes) return error(new Error('Draft exceeds 16 MiB. Use smaller images.'));
      download(project.id + '.workbench.json', data, 'application/json');
    };
    $('open-draft').onclick = () => $('draft-file').click();
    $('draft-file').onchange = async event => {
      const file = event.target.files[0];
      if (!file) return;
      event.target.value = '';
      try {
        if (file.size > maxBytes) throw new Error('Too large');
        const draft = JSON.parse(await file.text());
        if (!['account', 'blank'].includes(draft?.id) && !EmailCatalog.some(t => String(t.id) === draft?.id)) throw new Error('Unknown template');
        const next = await EmailUI.load(draft.id);
        const saved = EmailDelivery.restore(next, draft);
        if (!dialog.open || !confirm('Replace the current ' + (next.name || 'account kit') + ' draft with this file?')) return;
        dialog.close();
        onImport(next, saved);
      } catch {
        error(new Error('Choose a compatible Workbench draft (.workbench.json) up to 16 MiB.'));
      }
    };
    function switchView(showPlatforms) {
      $('exports').hidden = showPlatforms;
      $('platforms').hidden = !showPlatforms;
      $('export-tab').setAttribute('aria-pressed', !showPlatforms);
      $('platform-tab').setAttribute('aria-pressed', showPlatforms);
      $('delivery-error').textContent = '';
    }
    $('export-tab').onclick = () => switchView(false);
    $('platform-tab').onclick = () => switchView(true);
    EmailPlatforms.mount($('platforms'), {
      local, project, subject, imageCount, check, saveDraft: $('save-draft').onclick, openDraft: $('open-draft').onclick,
      onImages(images) { dialog.close(); onImages(images); },
    });
    $('dismiss').onclick = () => dialog.close();
    dialog.onclose = () => dialog.remove();
    dialog.showModal();
  }
  globalThis.EmailSend = { open, exportWorker };
})();
