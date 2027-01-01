import assert from 'node:assert/strict';
import { networkInterfaces } from 'node:os';
import { applyImageURLs, listmonkHTML, localImages, providerContent } from '../../scripts/provider-content.mjs';
import { checkImages, checkPreview, exerciseProvider, transactional } from './catalog.mjs';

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

async function verifySave(page, { project, operation, name }, saved) {
  const pack = EmailPacks[project.id];
  const { state, message } = EmailDelivery.restore(pack, project);
  if (operation === 'images') {
    await checkImages(localImages(pack, state), saved, mediaPrefix);
    return;
  }
  const campaign = operation === 'campaign';
  const content = providerContent(provider, operation, pack, state, message);
  const tx = transactional.has(project.id);
  const otp = project.id === '34';
  assert.equal(content.transactional, tx);
  const urls = await checkImages(content.images, saved, mediaPrefix);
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
  await checkPreview(page, html, expected, tx, provider, mediaPrefix);
  return item;
}

const hosted = await exerciseProvider({ provider, env, guardedFetch, mediaPrefix, verifySave, audience });
assert.equal(await emptyAudience(), audience);
assert.equal(uploads, hosted, 'Expected one upload per hosted file');
