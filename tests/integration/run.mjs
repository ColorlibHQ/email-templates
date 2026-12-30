import assert from 'node:assert/strict';
import { networkInterfaces } from 'node:os';
import { chromium } from 'playwright-core';
import { applyImageURLs, listmonkHTML, localImages, providerContent } from '../../scripts/provider-content.mjs';
import { createProviders } from '../../scripts/providers.mjs';
import { workbenchServer } from '../../scripts/workbench.mjs';
import { exerciseBrowser } from './browser.mjs';

const provider = process.argv[2];
assert.ok(['plunk', 'listmonk'].includes(provider));
assert.ok(Object.values(networkInterfaces()).flat().every(address => address.internal),
  'Use the isolated Docker runner. Detected a non-loopback network interface.');
const key = process.env.TEST_KEY;
assert.ok(key, 'Missing disposable API key');
const plunk = provider === 'plunk';
const endpoint = plunk ? 'http://127.0.0.1:19852' : 'http://127.0.0.1:19090';
const mediaPrefix = plunk ? 'http://127.0.0.1:19202/plunk-tests/' : endpoint + '/uploads/';
const from = 'studio@example.test';
// Check the application's classification independently before creating any drafts.
const transactional = new Set([
  'account', '10', '11', '21', '22', '23', '29', '30', '31', '34', '35', '39', '40', '41', '44', '45', '48',
]);
const unsubscribeTag = plunk ? '{{unsubscribeUrl}}' : '{{ UnsubscribeURL }}';
const actionTag = plunk ? '{{action_url | escape}}' : '{{ .Tx.Data.action_url }}';
const otpTag = plunk ? '{{otp_code}}' : '{{ .Tx.Data.otp_code }}';
const auth = plunk ? 'Bearer ' + key : 'Basic ' + Buffer.from('workbench:' + key).toString('base64');
const env = plunk ? { PLUNK_URL: endpoint, PLUNK_FROM: from, PLUNK_API_KEY: key }
  : { LISTMONK_URL: endpoint, LISTMONK_USER: 'workbench', LISTMONK_TOKEN: key };

async function read(path) {
  const response = await fetch(endpoint + path, { headers: { Authorization: auth }, redirect: 'error' });
  assert.ok(response.ok, `GET ${path} returned ${response.status}`);
  if (path.endsWith('/preview')) return response.text();
  const result = await response.json();
  return result.data ?? result;
}

async function emptyAudience() {
  if (plunk) {
    const segments = await read('/segments');
    assert.equal(segments.length, 1);
    assert.equal(segments[0].name, 'Empty test segment');
    assert.equal(segments[0].memberCount, 0);
    return 'segment:' + segments[0].id;
  }
  const list = await read('/api/lists/1');
  assert.equal(list.name, 'Empty test audience');
  assert.equal(list.subscriber_count, 0);
  return 'list:1';
}

// Independently restrict what the adapter can ask the real API to do.
const audience = await emptyAudience();
const allowed = new Set(plunk
  ? ['GET /segments', 'POST /uploads/image', 'POST /templates', 'POST /campaigns']
  : ['GET /api/lists', 'GET /api/templates', 'GET /api/templates/1', 'POST /api/media', 'POST /api/templates', 'POST /api/campaigns']);
let uploads = 0;
async function guardedFetch(url, options) {
  const { origin, pathname, search } = new URL(url);
  assert.equal(origin, endpoint);
  assert.ok(allowed.has(options.method + ' ' + pathname), 'Unexpected provider operation');
  if (options.method === 'GET' && pathname === '/api/templates') assert.equal(search, '?no_body=true');
  if (pathname.endsWith('/campaigns')) {
    const body = JSON.parse(options.body);
    assert.ok(!('status' in body || 'send_at' in body || 'scheduledFor' in body));
    if (plunk) {
      assert.equal(body.audienceType, 'SEGMENT');
      assert.equal('segment:' + body.segmentId, audience);
    } else {
      assert.deepEqual(body.lists, [1]);
    }
  }
  if (pathname === (plunk ? '/uploads/image' : '/api/media')) uploads++;
  return fetch(url, { ...options, redirect: 'error' });
}

let byteChecks = 0;
const media = new Set();
async function checkImages(images, saved) {
  assert.deepEqual(saved.images.map(i => i.path), images.map(i => i.path));
  const urls = new Map(saved.images.map(({ path, url }) => [path, url]));
  for (const { path, content } of images) {
    const url = urls.get(path);
    assert.ok(new URL(url).href.startsWith(mediaPrefix), 'Expected local media storage');
    // Email clients need to retrieve the original bytes with no API credentials.
    const response = await fetch(url, { redirect: 'error' });
    assert.ok(response.ok && response.headers.get('content-type')?.startsWith('image/'), path);
    assert.ok(Buffer.from(await response.arrayBuffer()).equals(Buffer.from(content, 'base64')), path);
    media.add(url);
    byteChecks++;
  }
  return urls;
}

async function checkPreview(page, html, expected, tx) {
  assert.ok(html.includes('<!--[if mso') && !html.includes('ZgotmplZ'), 'Invalid Outlook markup or URL');
  if (expected.includes('v:fill')) assert.ok(html.includes('v:fill'));
  if (!plunk) assert.ok(!html.includes('{{'), 'Unresolved listmonk directive');
  // No external font loads. Plunk's own Liquid renderer is checked in plunk.cjs.
  await page.setContent(html.replace(/<link\b[^>]*>|@import\s+url\([^)]*\);/gi, ''));
  const info = await page.evaluate(prefix => ({
    images: [...document.images].filter(el => el.src.startsWith(prefix)).map(el => el.naturalWidth),
    unsubscribe: [...document.links].some(a => /unsubscribe/i.test(a.textContent) &&
      a.getAttribute('href') && !a.getAttribute('href').startsWith('#')),
  }), mediaPrefix);
  assert.equal(info.images.length, (expected.match(/<img\b/g) ?? []).length);
  assert.ok(info.images.every(width => width > 0), 'Broken inline image');
  if (!tx) assert.ok(info.unsubscribe, 'Missing unsubscribe link');
}

async function verifySave(page, { project, operation, name }, saved) {
  const pack = EmailPacks[project.id];
  const { state, message } = EmailDelivery.restore(pack, project);
  if (operation === 'images') {
    await checkImages(localImages(pack, state), saved);
    return;
  }
  const campaign = operation === 'campaign';
  const content = providerContent(provider, operation, pack, state, message);
  const tx = transactional.has(project.id);
  const otp = project.id === '34';
  assert.equal(content.transactional, tx);
  const urls = await checkImages(content.images, saved);
  const expected = applyImageURLs(content.html, urls);
  assert.match(saved.id, plunk ? /^[\da-f-]{36}$/ : /^\d+$/);
  const path = (plunk ? '/' : '/api/') + operation + 's/' + saved.id;
  const item = await read(path);
  assert.equal(String(item.id), saved.id);
  assert.equal(item.name, name);
  assert.ok(item.body === (plunk ? expected : listmonkHTML(expected)), name + ' HTML changed');
  assert.doesNotMatch(item.body, /\b(?:src|background)="images\/|url\(["']?images\//);
  assert.equal(item.body.includes(unsubscribeTag), !tx);
  assert.equal(content.text.includes(unsubscribeTag), !tx);
  assert.equal(item.body.includes(actionTag), tx && !otp);
  if (['42', '43', '46', '47'].includes(project.id)) {
    assert.deepEqual(content.images.map(image => image.contentType), ['image/jpeg'], name);
    assert.ok(item.body.includes(`href="${unsubscribeTag}"`), name + ' needs an unsubscribe link');
  }
  if (['39', '40', '41', '44', '45', '48'].includes(project.id)) {
    assert.equal(urls.size, 0);
    assert.equal(saved.uploaded, 0);
    assert.doesNotMatch(item.body, /<img\b/i);
    assert.ok(item.body.includes(`href="${actionTag}"`), name + ' needs a dynamic action button');
    assert.ok(content.text.includes(plunk ? '{{action_url}}' : actionTag));
  }
  assert.equal(item.body.includes(plunk ? '{{otp_code | escape}}' : otpTag), otp);
  assert.equal(content.text.includes(otpTag), otp);
  if (otp) {
    assert.doesNotMatch(item.subject, /otp_code|action_url/);
    assert.doesNotMatch(item.body + content.text, /action_url/);
  }
  if (plunk || tx || campaign) assert.equal(item.subject, content.subject);
  if (plunk) {
    assert.equal(item.from, from);
    assert.equal(item.type, tx ? 'TRANSACTIONAL' : 'HEADLESS');
    if (campaign) {
      assert.equal(item.status, 'DRAFT');
      assert.equal('segment:' + item.segmentId, audience);
      assert.equal(item.scheduledFor, null);
      assert.equal(item.sentAt, null);
      assert.equal(item.sentCount, 0);
    }
  } else if (campaign) {
    assert.equal(item.status, 'draft');
    assert.ok(!item.send_at && !item.started_at && !item.sent);
    assert.deepEqual(item.lists.map(l => l.id), [1]);
    assert.equal(item.template_id, 1);
    assert.ok(item.altbody === content.text && item.altbody.includes('{{ UnsubscribeURL }}'));
  } else {
    assert.equal(item.type, tx ? 'tx' : 'campaign');
    assert.equal(item.body.includes('{{ template "content" . }}'), !tx);
  }
  const html = plunk ? item.body : await read(path + '/preview');
  // listmonk previews use a dummy transaction without .Tx.Data. Check that
  // the real preview consumed the directive without ever calling /api/tx.
  if (otp && !plunk) assert.doesNotMatch(html, /otp_code|action_url/);
  for (const url of urls.values()) assert.ok(html.includes(url), 'Missing hosted URL in ' + name);
  await checkPreview(page, html, expected, tx);
  return item;
}

async function exerciseCatalog(origin, verify) {
  const html = await (await fetch(origin, { redirect: 'error' })).text();
  const meta = html.match(/name="local-workbench" content="([^"]+)"/)[1];
  const settings = JSON.parse(Buffer.from(meta, 'base64'));
  assert.deepEqual(settings.options, {}, 'Mail transports must be disabled');
  assert.ok(settings.providers[provider].ready);
  const designs = [];
  const minimumVariants = { 40: 3, 41: 2, 42: 2, 45: 2 };
  for (const { id } of EmailCatalog) {
    await import('../../gallery/packs/' + id + '.js');
    const variants = EmailPacks[id].presets?.options.length ?? 1;
    assert.ok(variants >= (minimumVariants[id] ?? 1), 'Missing preset for design ' + id);
    for (let preset = 0; preset < variants; preset++) designs.push([String(id), 0, preset]);
  }
  for (const id of [33, 34, 35, 36, 37, 38, 39, 40, 41, 42, 43, 44, 45, 46, 47, 48]) {
    assert.ok(EmailCatalog.some(design => design.id === id), 'Missing catalog design ' + id);
  }
  await import('../../gallery/packs/account.js');
  designs.push(...AccountKit.defaults.map((_, message) => ['account', message, 0]));
  const presetBodies = new Set();
  for (const [id, message, preset] of designs) {
    const pack = EmailPacks[id];
    const initial = id === 'account' ? {
      brand: 'Local Studio', accent: '#0066ff', headings: 'sans', destination: 'supabase',
      messages: structuredClone(AccountKit.defaults),
    } : EmailCore.draft(pack);
    const state = preset ? EmailCore.withPreset(pack, initial, preset) : initial;
    if (pack.presets) assert.equal(EmailCore.presetIndex(pack, state), preset);
    const project = EmailDelivery.project(pack, state, message);
    const tx = transactional.has(id);
    assert.equal(EmailDelivery.transactional(id), tx, 'Unexpected delivery type for ' + id);
    if (tx) assert.throws(() => providerContent(provider, 'campaign', pack, state, message), /transactional/);
    let template;
    for (const operation of tx ? ['template'] : ['template', 'campaign']) {
      const name = `Design ${id}-${message}-${preset} ${operation}`;
      const request = { provider, operation, project, name, audience: operation === 'campaign' ? audience : undefined };
      const response = await fetch(origin + '/api/provider', {
        method: 'POST', redirect: 'error', body: JSON.stringify(request),
        headers: { origin, 'Content-Type': 'application/json', 'X-Workbench-Token': settings.token },
      });
      const saved = await response.json();
      assert.ok(response.ok, name + ' failed. ' + saved.message);
      if (['33', '36', '37', '38'].includes(id)) {
        assert.ok(saved.images.length, name + ' should include hosted images');
      }
      const item = await verify(request, saved);
      if (pack.presets && operation === 'template') {
        assert.ok(!presetBodies.has(item.body), name + ' duplicated a previous preset');
        presetBodies.add(item.body);
        if (preset) assert.equal(saved.uploaded, 0, 'Copy presets should reuse existing images');
      }
      if (operation === 'template') template = saved;
      else {
        assert.equal(saved.uploaded, 0, 'Draft should reuse template images');
        assert.deepEqual(saved.images, template.images);
      }
    }
  }
  console.log(`${provider} catalog passed for ${designs.length} messages and ${byteChecks} image comparisons`);
}

const app = workbenchServer({}, createProviders(env, guardedFetch));
const browser = await chromium.launch({ args: ['--disable-background-networking'] });
try {
  await new Promise(resolve => app.listen(0, '127.0.0.1', resolve));
  const origin = 'http://127.0.0.1:' + app.address().port;
  const preview = await browser.newPage({ javaScriptEnabled: false, serviceWorkers: 'block' });
  await preview.route('**/*', route => {
    const request = route.request();
    if (request.method() === 'GET' && request.url().startsWith(mediaPrefix)) return route.continue();
    return route.abort();
  });
  const verify = (request, saved) => verifySave(preview, request, saved);
  await exerciseCatalog(origin, verify);
  await exerciseBrowser({ browser, origin, provider, audience, mediaPrefix, verify });
  assert.equal(await emptyAudience(), audience);
  assert.equal(uploads, media.size, 'Expected one upload per hosted file');
  console.log(`${provider} UI passed. Checked ${byteChecks} image references across ${media.size} hosted files.`);
} finally {
  await browser.close();
  app.closeAllConnections();
  app.close();
}
