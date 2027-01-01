// Platform saves run through the same local-only companion as test sending.
// This screen never accepts provider credentials, URLs or custom API requests.
(() => {
  'use strict';
  const names = { plunk: 'Plunk', listmonk: 'listmonk', mautic: 'Mautic' };

  function mauticNote(id, transactional) {
    const saved = 'Creates a new, unpublished Mautic template email. ';
    if (id === '34') return saved + 'Supply a six-digit string for the {otp_code} custom token before use.';
    if (transactional) return saved + 'Set the {action_url} custom token for dynamic buttons before use.';
    return saved + 'Review the unsubscribe link in Mautic before use.';
  }

  function mount(panel, { local, project, subject, imageCount, issues, onImages, saveDraft, openDraft }) {
    const { escape } = EmailCore;
    const transactional = EmailDelivery.transactional(project.id);
    const count = imageCount || 0;
    const options = local?.providers;
    const initial = Object.keys(names).find(id => options?.[id]?.ready) || 'plunk';
    const $ = id => panel.querySelector('#' + id);
    panel.innerHTML = `<section>
      <h3>Save to a platform</h3>
      <p>${escape(subject || 'Missing subject')}</p>
      <div class="segments" role="group" aria-label="Platform">
        ${Object.entries(names).map(([id, name]) => `<button data-platform="${id}">${name}</button>`).join('')}
      </div>
      <div id="connect-platform" class="delivery-info">
        <p id="connect-hint"></p>
        <code>npm ci --omit=dev
npm run workbench -- /path/to/private.env</code>
        <a id="platform-help" target="_blank" rel="noopener noreferrer">Setup instructions ↗</a>
      </div>
      <div id="platform-form">
        <p id="platform-account"></p>
        <label class="field">Action
          <select id="platform-operation"></select>
        </label>
        <label class="field" id="platform-title">Name
          <input id="platform-name" maxlength="100" type="text" autocomplete="off">
        </label>
        <label class="field" id="audience-field" hidden><span></span>
          <select id="platform-audience"></select>
        </label>
        <p id="audience-note"></p>
        <p id="platform-note"></p>
        <p id="asset-note"></p>
        ${issues.length ? `<details id="platform-checks"><summary>Review before sending (${issues.length})</summary><ul>${issues.map(s => '<li>' + escape(s) + '</li>').join('')}</ul></details>` : ''}
        <button id="platform-save" class="primary"></button>
        <p id="platform-result" role="status"></p>
        <div id="hosted-images" hidden>
          <details><summary>Uploaded image URLs</summary><ul></ul></details>
          <button id="apply-images">Use hosted images in this draft</button>
        </div>
      </div>
    </section>
    <section>
      <h3>Move a draft</h3>
      <p>${local ? 'Save a copy to your computer or open a draft from the gallery.' : 'Save your changes here and open the file in the local Workbench.'}</p>
      <div class="draft-actions"><button id="platform-download">Save draft</button>
      <button id="platform-import">Open draft</button></div>
    </section>`;
    $('platform-download').onclick = saveDraft;
    $('platform-import').onclick = openDraft;
    const buttons = [...panel.querySelectorAll('[data-platform]')];
    const action = $('platform-operation'), title = $('platform-name'), audience = $('platform-audience');
    const save = $('platform-save'), result = $('platform-result');
    title.value = subject.slice(0, 100);
    let provider, waiting = false, completed = false;

    async function request(values) {
      if (provider === 'mautic' && !['template', 'images'].includes(values.operation)) {
        throw new Error('Choose a template or image upload for Mautic.');
      }
      const body = JSON.stringify({ provider, ...values });
      if (new Blob([body]).size > EmailDelivery.maxBytes) throw new Error('Draft exceeds 16 MiB. Use smaller images.');
      const response = await fetch('/api/provider', {
        method: 'POST', redirect: 'error', body,
        headers: { 'Content-Type': 'application/json', 'X-Workbench-Token': local.token },
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.message);
      return data;
    }

    function updateButton() {
      const images = action.value === 'images';
      save.textContent = waiting ? 'Working…' : images ? 'Upload images' :
        (count ? 'Upload & save ' : 'Save ') + (provider === 'mautic' ? 'unpublished email'
          : action.value === 'campaign' ? 'campaign draft' : 'template');
      save.disabled = waiting || completed || !options?.[provider]?.ready || (!images && !title.value.trim()) ||
        (action.value === 'campaign' && !audience.value) ||
        (provider === 'plunk' && !options?.plunk?.from && !images);
    }

    function busy(value) {
      waiting = value;
      for (const control of [...buttons, action, title, audience, $('platform-import')]) control.disabled = value;
      updateButton();
    }

    function reset() {
      completed = false;
      result.textContent = '';
      result.className = '';
      $('hosted-images').hidden = true;
      updateButton();
    }

    function problem(err) {
      result.className = 'problem';
      result.textContent = err instanceof TypeError || err instanceof SyntaxError
        ? 'Connection lost. Check the provider before retrying.' : err.message;
    }

    async function configure() {
      reset();
      const plunk = provider === 'plunk', mautic = provider === 'mautic';
      const config = options?.[provider];
      const campaign = action.value === 'campaign';
      const images = action.value === 'images';
      $('connect-platform').hidden = !!config?.ready;
      $('platform-form').hidden = !config?.ready;
      $('audience-field').hidden = !campaign;
      $('audience-note').textContent = '';
      audience.replaceChildren();
      if (!config?.ready) {
        const keys = mautic ? 'MAUTIC_URL and either MAUTIC_ACCESS_TOKEN or both MAUTIC_USER and MAUTIC_PASSWORD'
          : plunk ? 'PLUNK_API_KEY and PLUNK_FROM' : 'LISTMONK_URL, LISTMONK_USER and LISTMONK_TOKEN';
        $('platform-help').href = 'https://github.com/ColorlibHQ/email-templates#' + (mautic ? 'mautic' : 'plunk-and-listmonk');
        $('connect-hint').textContent = (config?.invalid ? 'Check the base URL and credentials. ' : '') +
          'Keep credentials on your computer. Copy workbench.env.example outside the repository, set ' + keys +
          ' and start the local Workbench. ' + (mautic ? 'Save unpublished template emails there. Uploaded images are public even if the email stays unpublished.'
            : 'You can upload images, create templates and save campaign drafts there.');
        return;
      }
      $('platform-account').textContent = config.host + (config.from ? ' · ' + config.from : '');
      $('platform-title').hidden = images;
      if ($('platform-checks')) $('platform-checks').hidden = images;
      $('asset-note').textContent = count
        ? count + ' local image' + (count === 1 ? '' : 's') + ' will be public on ' + names[provider] +
          (mautic ? ' even if the email stays unpublished.' : '.') + ' Existing uploads from this session are reused.'
        : 'No local images to upload.';
      $('platform-note').textContent = images ? 'After uploading, you can apply the hosted URLs to this draft.'
        : mautic ? mauticNote(project.id, transactional)
        : plunk && !config.from ? 'Set PLUNK_FROM to your verified sender and restart Workbench.'
        : campaign ? 'Creates an unscheduled draft. Nothing is sent.' + (plunk ? '' : ' Adds a plain HTML wrapper template if needed.')
        : project.id === '34' ? 'Creates a verification template. Supply otp_code as a six-digit string from your app.'
        : transactional ? 'Creates the selected message as a new template. Supply action_url for dynamic buttons.'
        : 'Creates a new template with a working unsubscribe tag.' + (plunk ? '' : ' A content slot is added below the design.');
      if (!campaign) return;
      $('audience-field').querySelector('span').textContent = plunk ? 'Audience' : 'Mailing list';
      audience.add(new Option('Loading…', ''));
      busy(true);
      try {
        const { audiences } = await request({ operation: 'audiences' });
        audience.options[0].text = plunk ? 'Choose an audience' : 'Choose a mailing list';
        for (const row of audiences) audience.add(new Option(row.name, row.id));
        if (plunk) audience.add(new Option('All contacts', 'all'));
        if (!audiences.length) $('audience-note').textContent = plunk ? 'No saved segments.' : 'Create an active list in listmonk first.';
      } catch (e) {
        audience.options[0].text = 'Unavailable';
        problem(e);
      } finally {
        busy(false);
      }
    }

    function choose(id) {
      if (id === provider || waiting) return;
      provider = id;
      for (const b of buttons) b.setAttribute('aria-pressed', b.dataset.platform === id);
      // Rebuild options on every switch so a campaign and its audience cannot
      // carry over from another platform into a Mautic save.
      const previous = action.value;
      const template = id === 'mautic' ? 'Unpublished template email'
        : 'Save a new ' + (transactional ? 'transactional' : 'marketing') + ' template';
      action.replaceChildren(new Option(template, 'template'));
      if (!transactional && id !== 'mautic') action.add(new Option('Save a campaign draft', 'campaign'));
      if (count) action.add(new Option('Upload images only', 'images'));
      if ([...action.options].some(option => option.value === previous)) action.value = previous;
      configure();
    }

    for (const button of buttons) button.onclick = () => choose(button.dataset.platform);
    action.onchange = configure;
    title.oninput = reset;
    audience.onchange = () => {
      reset();
      $('audience-note').textContent = audience.value === 'all' ? 'This draft targets all contacts. Review the audience in Plunk before sending.' : '';
    };
    save.onclick = async () => {
      if (waiting || save.disabled || !options?.[provider]?.ready) return;
      reset();
      busy(true);
      const operation = action.value;
      const audienceID = operation === 'campaign' ? audience.value : undefined;
      try {
        const data = await request({ operation, project, name: title.value.trim(), audience: audienceID });
        completed = true;
        result.className = 'ok';
        const kind = provider === 'mautic' ? 'Unpublished template email' : operation === 'campaign' ? 'Draft' : 'Template';
        result.textContent = (data.id ? kind + ' saved to ' + names[provider] + ' · ID ' + data.id + '. ' : '') +
          (data.images.length ? 'Uploaded ' + data.uploaded + ', reused ' + (data.images.length - data.uploaded) + '. ' : '') +
          (provider === 'mautic' && data.id ? 'Review formatting and links in Channels → Emails.' : '');
        if (data.images.length) {
          $('hosted-images').hidden = false;
          const list = $('hosted-images').querySelector('ul');
          list.replaceChildren();
          for (const item of data.images) {
            const row = document.createElement('li');
            row.textContent = item.path + ' → ' + item.url;
            list.append(row);
          }
          $('apply-images').onclick = () => onImages(data.images);
        }
      } catch (err) {
        problem(err);
      } finally {
        busy(false);
        result.scrollIntoView({ block: 'nearest' });
      }
    };
    choose(initial);
  }

  globalThis.EmailPlatforms = { mount };
})();
