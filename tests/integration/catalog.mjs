import assert from 'node:assert/strict';
import { chromium } from 'playwright-core';
import { providerContent } from '../../scripts/provider-content.mjs';
import { createProviders } from '../../scripts/providers.mjs';
import { workbenchServer } from '../../scripts/workbench.mjs';
import { exerciseBrowser } from './browser.mjs';

// Check the application's classification independently before creating any drafts.
export const transactional = new Set([
  'account', '10', '11', '21', '22', '23', '29', '30', '31', '34', '35', '39', '40', '41', '44', '45', '48',
]);

// The photo, article and left column share a single hosted file.
function newsletter(pack, state) {
  state.values[0] = 'New studio newsletter — Test';
  state.values[1] = 'Short preview';
  for (const type of ['heading', 'paragraph', 'image', 'button', 'divider', 'article', 'columns']) {
    state = EmailCore.insert(pack, state, type);
  }
  const columns = state.order.at(-2);
  state = EmailStyles.update(pack, state, columns, {
    background: '#f8ebd1', ratio: 60, left: 'story', right: 'text', headingColor: '#14341a',
  });
  const { fields } = EmailCore.expand(pack, state);
  assert.equal(state.order.at(-1), 0, 'Keep the footer below the added blocks');
  for (const [position, type, text] of [
    [0, 'copy', 'Studio open day'], [1, 'copy', 'Join us on Friday.'],
    [3, 'link', 'https://example.test/open-day'], [3, 'button', 'Reserve a spot'],
  ]) {
    const index = fields.findIndex(f => f.section === state.order[position] && f.type === type);
    assert.ok(index >= 0, 'Missing ' + type + ' in the new email');
    state.values[index] = text;
    if (position === 1) {
      state.marks = { [index]: [{ start: 11, end: 17, href: 'https://example.test/day', bold: true, italic: true }] };
    }
  }
  const slots = fields.flatMap((f, index) => f.section === columns ? [index] : []);
  assert.equal(slots.length, 12);
  function editColumn([, alt, heading, body, link, label], description, title, text, slug, cta) {
    state.values[alt] = description;
    state.values[heading] = title;
    state.values[body] = text;
    state.values[link] = 'https://example.test/' + slug;
    state.values[label] = cta;
  }
  editColumn(slots, 'Studio workbench', 'Morning workshop', 'Bring a sketchbook.', 'workshop', 'Join the workshop');
  editColumn(slots.slice(6), 'Hidden second photo', 'Afternoon talk', 'Doors open at two.', 'talk', 'Book a seat');
  return state;
}

// Inspect the saved provider preview, including visible text and computed CSS.
async function checkNewsletter(page, body, images) {
  assert.deepEqual(images.map(image => image.path), ['images/workbench-photo.jpg']);
  assert.match(body, /Studio open day[\s\S]+Join us on [\s\S]+Friday[\s\S]+href="https:\/\/example\.test\/open-day"[\s\S]+Reserve a spot/);
  const friday = page.locator('a[href="https://example.test/day"] strong em');
  assert.ok(await friday.isVisible());
  assert.equal(await friday.textContent(), 'Friday');
  assert.doesNotMatch(body, /Hidden second photo/);
  const photos = page.locator('img');
  assert.deepEqual(await photos.evaluateAll(nodes => nodes.map(img => img.src)), Array(3).fill(images[0].url));
  assert.ok(await page.locator('img[alt="Studio workbench"]').isVisible());
  for (const [slug, label] of [['workshop', 'Join the workshop'], ['talk', 'Book a seat']]) {
    const cta = page.locator('a[href="https://example.test/' + slug + '"]');
    assert.ok(await cta.isVisible());
    assert.equal((await cta.innerText()).trim(), label);
  }
  for (const text of ['Morning workshop', 'Bring a sketchbook.', 'Afternoon talk', 'Doors open at two.']) {
    assert.ok(await page.getByText(text, { exact: true }).isVisible(), text);
  }
  const [left, right] = await page.locator('.mj-column-per-60, .mj-column-per-40')
    .evaluateAll(nodes => nodes.map(node => node.getBoundingClientRect().toJSON()));
  assert.ok(left && right && right.x > left.x && Math.abs(left.width / (left.width + right.width) - 0.6) < 0.01,
    'Expected two visible columns with a 60/40 split');
  const colors = await page.getByText('Morning workshop', { exact: true }).evaluate(heading => {
    const backgrounds = [];
    for (let node = heading; node; node = node.parentElement) backgrounds.push(getComputedStyle(node).backgroundColor);
    return { heading: getComputedStyle(heading).color, backgrounds };
  });
  assert.equal(colors.heading, 'rgb(20, 52, 26)');
  assert.ok(colors.backgrounds.includes('rgb(248, 235, 209)'));
}

let byteChecks = 0;
const media = new Set();
export async function checkImages(images, saved, mediaPrefix) {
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

export async function checkPreview(page, html, expected, tx, provider, mediaPrefix) {
  assert.ok(html.includes('<!--[if mso') && !html.includes('ZgotmplZ'), 'Invalid Outlook markup or URL');
  if (expected.includes('v:fill')) assert.ok(html.includes('v:fill'));
  if (provider === 'listmonk') assert.ok(!html.includes('{{'), 'Unresolved listmonk directive');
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

async function exerciseCatalog(origin, verify, provider, audience, preview) {
  const html = await (await fetch(origin, { redirect: 'error' })).text();
  const meta = html.match(/name="local-workbench" content="([^"]+)"/)[1];
  const settings = JSON.parse(Buffer.from(meta, 'base64'));
  assert.deepEqual(settings.options, {}, 'Mail transports must be disabled');
  assert.ok(settings.providers[provider].ready);
  const designs = [];
  const minimumVariants = { 40: 3, 41: 2, 42: 2, 45: 2 };
  for (const { id } of [...EmailCatalog, { id: 'blank' }]) {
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
    let state = preset ? EmailCore.withPreset(pack, initial, preset) : initial;
    if (id === 'blank') state = newsletter(pack, state);
    if (pack.presets) assert.equal(EmailCore.presetIndex(pack, state), preset);
    const project = EmailDelivery.project(pack, state, message);
    if (id === 'blank') assert.equal(project.version, 5);
    const tx = transactional.has(id);
    assert.equal(EmailDelivery.transactional(id), tx, 'Unexpected delivery type for ' + id);
    if (tx) assert.throws(() => providerContent(provider, 'campaign', pack, state, message), /transactional/);
    let template;
    for (const operation of tx || provider === 'mautic' ? ['template'] : ['template', 'campaign']) {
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
      if (id === 'blank') await checkNewsletter(preview, item.body, saved.images);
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

export async function exerciseProvider({ provider, env, guardedFetch, mediaPrefix, verifySave, audience }) {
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
    await exerciseCatalog(origin, verify, provider, audience, preview);
    await exerciseBrowser({ browser, origin, provider, audience, mediaPrefix, verify });
    console.log(`${provider} UI passed. Checked ${byteChecks} image references across ${media.size} hosted files.`);
    return media.size;
  } finally {
    await browser.close();
    app.closeAllConnections();
    app.close();
  }
}
