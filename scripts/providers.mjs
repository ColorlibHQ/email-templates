// These adapters can create drafts and templates, never send or schedule.
// Credentials and endpoint configuration come exclusively from the local process.
import { createHash } from 'node:crypto';
import { providerClient, ProviderError } from './provider-http.mjs';
import { applyImageURLs, listmonkHTML, localImages, providerContent } from './provider-content.mjs';

const slot = '{{ template "content" . }}';
const recordID = value => typeof value === 'string' && /^[a-zA-Z0-9_-]{1,128}$/.test(value);
const numericID = value => Number.isSafeInteger(value) && value > 0;
const uncertain = 'Save unconfirmed. An item may already have been created.';

function audienceOptions(rows, plunk) {
  if (!Array.isArray(rows)) throw new ProviderError('Could not read the audience list.');
  return rows.filter(r => typeof r?.name === 'string' && (plunk
    ? recordID(r.id) : numericID(r.id) && (!r.status || r.status === 'active')))
    .map(r => ({ id: (plunk ? 'segment:' : 'list:') + r.id, name: r.name }));
}

function plunkAPI(client, from) {
  return {
    upload: '/uploads/image', field: 'image',
    async audiences() {
      return audienceOptions(await client.request('/segments'), true);
    },
    async save({ name, subject, body, transactional, audience }) {
      // Workbench supplies its own unsubscribe link. HEADLESS respects opt-outs.
      const fields = { name, subject, body, from, type: transactional ? 'TRANSACTIONAL' : 'HEADLESS' };
      if (!audience) {
        const result = await client.request('/templates', fields);
        if (!recordID(result?.id)) throw new ProviderError(uncertain);
        return result.id;
      }
      const target = audience === 'all' ? { audienceType: 'ALL' }
        : { audienceType: 'SEGMENT', segmentId: audience.slice('segment:'.length) };
      const result = await client.request('/campaigns', { ...fields, ...target });
      if (!recordID(result?.id) || result.status !== 'DRAFT' || result.scheduledFor ||
          (result.audienceType && result.audienceType !== target.audienceType) ||
          (result.segmentId && result.segmentId !== target.segmentId)) {
        throw new ProviderError(uncertain);
      }
      return result.id;
    },
  };
}

function listmonkAPI(client) {
  async function wrapper() {
    // A library of full MJML bodies can exceed the response limit. Only
    // inspect the Workbench wrapper or default, and verify its actual markup.
    const name = 'Workbench HTML';
    const templates = await client.request('/api/templates?no_body=true');
    if (!Array.isArray(templates)) throw new ProviderError('Could not read listmonk templates.');
    for (const t of templates) {
      if (t.type !== 'campaign' || !numericID(t.id)) continue;
      if (t.body?.trim() === slot) return t.id;
      if (t.name !== name && !t.is_default) continue;
      const item = await client.request('/api/templates/' + t.id);
      if (item?.id !== t.id || typeof item.body !== 'string') throw new ProviderError('Could not verify the listmonk wrapper.');
      if (item.type === 'campaign' && item.body.trim() === slot) return item.id;
    }
    const created = await client.request('/api/templates', { name, type: 'campaign', body: slot });
    if (!numericID(created?.id)) throw new ProviderError(uncertain);
    return created.id;
  }
  return {
    upload: '/api/media', field: 'file',
    async audiences() {
      const rows = await client.request('/api/lists?status=active&minimal=true&per_page=all');
      return audienceOptions(rows?.results ?? rows, false);
    },
    async save({ name, subject, body, text, transactional, audience }) {
      body = listmonkHTML(body);
      if (!audience) {
        const result = await client.request('/api/templates', transactional
          ? { name, type: 'tx', subject, body } : { name, type: 'campaign', body });
        if (!numericID(result?.id)) throw new ProviderError(uncertain);
        return String(result.id);
      }
      const list = Number(audience.slice('list:'.length));
      const result = await client.request('/api/campaigns', {
        name, subject, body, altbody: text, lists: [list], template_id: await wrapper(),
        type: 'regular', content_type: 'html', messenger: 'email',
      });
      if (!numericID(result?.id) || result.status !== 'draft' || result.send_at ||
          (Array.isArray(result.lists) && (result.lists.length !== 1 || result.lists[0].id !== list))) {
        throw new ProviderError(uncertain);
      }
      return String(result.id);
    },
  };
}

function mauticAPI(client, base) {
  const { origin, port } = new URL(base);
  return {
    upload: '/api/files/images/new', field: 'file',
    imageURL(result) {
      let url = result?.file?.link;
      // Mautic 7 can append getPort() to a host that already includes it.
      // Repair only the exact, duplicated port of the configured instance.
      if (port && typeof url === 'string' && url.startsWith(origin + ':' + port + '/')) {
        url = origin + url.slice(origin.length + port.length + 1);
      }
      return client.imageURL(url);
    },
    async save({ name, subject, body, text }) {
      const created = await client.request('/api/emails/new', {
        name, subject, customHtml: body, plainText: text,
        emailType: 'template', isPublished: false, publicPreview: false,
      });
      const id = created?.email?.id;
      if (!numericID(id)) throw new ProviderError(uncertain);
      // Check the persisted state. A failed read must never trigger another create.
      let email;
      try {
        ({ email } = await client.request('/api/emails/' + id));
      } catch {
        throw new ProviderError('Could not verify Mautic email ' + id + '. Check its status and your read permissions before retrying.');
      }
      if (email?.id !== id || email.emailType !== 'template' || email.isPublished !== false ||
          email.publicPreview !== false || email.publishUp || email.publishDown || email.lists?.length ||
          !email.customHtml || !email.plainText) {
        throw new ProviderError(uncertain);
      }
      return String(id);
    },
  };
}

function integration(id, base, credentials, from, fetchImpl) {
  let client;
  if (!credentials) return { config: { ready: false } };
  try { client = providerClient(base, credentials, fetchImpl); }
  catch { return { config: { ready: false, invalid: true } }; }
  const plunk = id === 'plunk';
  const api = plunk ? plunkAPI(client, from) : id === 'mautic' ? mauticAPI(client, base) : listmonkAPI(client);
  const config = { ready: true, host: new URL(base).host, from };
  // Per-provider, in-memory only. A partial failure must not upload the same
  // image repeatedly on the next attempt. Never store image bytes in the cache.
  const cache = new Map();

  async function save({ operation, name, audience }, pack, state, message) {
    if (!['template', 'campaign', 'images'].includes(operation)) throw new ProviderError('Select a save option.');
    if (operation === 'campaign' && !api.audiences) throw new ProviderError('This provider only supports images and templates.');
    const imagesOnly = operation === 'images';
    if (!imagesOnly) {
      if (typeof name !== 'string' || !name.trim() || name.length > 100 || /[\x00-\x1f\x7f]|\{[{%]/.test(name)) {
        throw new ProviderError('Enter a single-line name of up to 100 characters.');
      }
      if (plunk && !from) throw new ProviderError('Set PLUNK_FROM to a verified sender and restart Workbench.');
    }
    let content;
    try {
      content = imagesOnly ? { images: localImages(pack, state) }
        : providerContent(id, operation, pack, state, message);
    } catch (error) {
      throw new ProviderError(error.message);
    }
    if (imagesOnly && !content.images.length) throw new ProviderError('No local images to upload.');
    if (operation === 'campaign') {
      if (content.transactional) throw new ProviderError('Save transactional messages as templates.');
      if (!audience || !(plunk && audience === 'all') && !(await api.audiences()).some(a => a.id === audience)) {
        throw new ProviderError('Choose an available audience for this draft.');
      }
    } else if (audience !== undefined) {
      throw new ProviderError('Only campaign drafts take an audience.');
    }

    const urls = new Map();
    let uploaded = 0;
    try {
      for (const { content: data, contentType, path, filename } of content.images) {
        const bytes = Buffer.from(data, 'base64');
        const hash = createHash('sha256').update(bytes).digest('hex');
        let url = cache.get(hash);
        if (!url) {
          const form = new FormData();
          form.append(api.field, new Blob([bytes], { type: contentType }), filename);
          const result = await client.request(api.upload, form);
          url = api.imageURL ? api.imageURL(result) : client.imageURL(result?.url);
          if (cache.size >= 256) cache.delete(cache.keys().next().value);
          cache.set(hash, url);
          uploaded++;
        }
        urls.set(path, url);
      }

      const result = { images: Array.from(urls, ([path, url]) => ({ path, url })), uploaded };
      if (!imagesOnly) {
        result.id = await api.save({
          name: name.trim(), subject: content.subject, body: applyImageURLs(content.html, urls),
          text: content.text, transactional: content.transactional, audience,
        });
      }
      return result;
    } catch (error) {
      const detail = error instanceof ProviderError ? error.message : 'The provider could not confirm the save.';
      const partial = uploaded ? uploaded + ' image' + (uploaded === 1 ? '' : 's') + ' uploaded. ' : '';
      const advice = detail.includes('before retrying') ? '' : ' Review the provider before retrying.';
      throw new ProviderError(partial + detail + advice);
    }
  }

  return { config, audiences: api.audiences, save };
}

function mauticProvider({ MAUTIC_URL: url, MAUTIC_USER: user, MAUTIC_PASSWORD: password, MAUTIC_ACCESS_TOKEN: token }, fetchImpl) {
  if (!user && !password && !token) return { config: { ready: false } };
  const bearer = token && !/\s/.test(token) && !user && !password;
  const basic = !token && user && !/[:\s\x00-\x1f\x7f]/.test(user) && password && !/[\x00-\x1f\x7f]/.test(password);
  if ((!bearer && !basic) || /\/api\/*$/i.test(url)) return { config: { ready: false, invalid: true } };
  const auth = bearer ? 'Bearer ' + token : 'Basic ' + Buffer.from(user + ':' + password).toString('base64');
  return integration('mautic', url, auth, '', fetchImpl);
}

export function createProviders(env = process.env, fetchImpl = globalThis.fetch) {
  const { PLUNK_API_KEY: key, PLUNK_FROM: from, LISTMONK_USER: user, LISTMONK_TOKEN: token } = env;
  return {
    plunk: integration('plunk', env.PLUNK_URL || 'https://next-api.useplunk.com',
      /^sk_\S+$/.test(key) && 'Bearer ' + key,
      from && /^[^\s,;<>@]+@[^\s,;<>@]+\.[^\s,;<>@]+$/.test(from) ? from : '', fetchImpl),
    listmonk: integration('listmonk', env.LISTMONK_URL,
      user && !/[:\s]/.test(user) && token && !/\s/.test(token) &&
        'Basic ' + Buffer.from(user + ':' + token).toString('base64'), '', fetchImpl),
    mautic: mauticProvider(env, fetchImpl),
  };
}
